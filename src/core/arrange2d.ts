/**
 * 阶段05 — 二维投影线段的精确排列（arrangement）与深度遮挡判定。
 *
 * 输入：某视图下已按 3D 可见性初分的可见/隐藏投影线段（携带 3D 源点）。
 * 处理（全部确定性几何运算，不依赖面朝向猜测）：
 *  1. 相交分割：所有线段两两求交（真交叉 + T 形接点 + 共线重叠端点），
 *     在交点处把线段切成原子区间 —— 重合/相交区间因此可被精确处理。
 *  2. 共线重合合并：同一直线上的原子区间按优先级合并：
 *     可见粗实线 > 不可见虚线（GB 可见优先）；同优先级重合去重。
 *  3. 深度遮挡复核：对每个区间用 BVH 射线在 1/4、1/2、3/4 处做深度测试
 *     （观察方向射线是否先命中其它表面），与初分不一致时二分定位遮挡边界
 *     并重新切分 —— 避免仅凭面朝向或粗采样决定隐藏线。
 *  4. 重链化：同类型原子区间按端点邻接链化为折线（优先最直延续），
 *     共线点简化，闭合环恢复；保留 3D 源点链供 3D-2D 联动。
 *
 * 适用范围：正交投影下的直线段 arrangements（轴对齐直棱柱/阶梯/切割/开槽/孔板
 * 的投影均为直线段）。曲线轮廓以离散折线输入，同样适用本排列，但曲线本身精度
 * 取决于上游离散（96 段），见 PROJECTION.md 局限。
 */
import type { Point2, Vec3, ViewId } from './types';
import { isPointVisible, type SolidMesh } from './solid';
import { VIEW_DIRS } from './edges';

export interface ProjSeg {
  a: Point2;
  b: Point2;
  type: 'visible' | 'hidden';
  sa: Vec3;
  sb: Vec3;
}

export interface ArrangedPolyline {
  points: Point2[];
  closed: boolean;
  source: Vec3[];
}

export interface ArrangedView {
  visible: ArrangedPolyline[];
  hidden: ArrangedPolyline[];
}

const PRIORITY: Record<ProjSeg['type'], number> = { visible: 2, hidden: 1 };

interface Atom {
  a: Point2;
  b: Point2;
  type: ProjSeg['type'];
  sa: Vec3;
  sb: Vec3;
  /** 所在直线的单位方向与投影参数区间 */
  dx: number;
  dy: number;
  s: number;
  e: number;
  /** a/b 端点沿规范方向的投影参数（方向翻转时与 s/e 顺序可能相反） */
  pa: number;
  pb: number;
  lineKey: string;
}

function lerp2(a: Point2, b: Point2, t: number): Point2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
function lerp3(a: Vec3, b: Vec3, t: number): Vec3 {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
}

/** 步骤1：两两求交并在交点处切分为原子区间 */
function splitAtoms(segs: ProjSeg[], tol: number): Atom[] {
  const n = segs.length;
  const cuts: number[][] = segs.map(() => [0, 1]);
  const addCut = (i: number, t: number): void => {
    if (t > 1e-9 && t < 1 - 1e-9) cuts[i].push(t);
  };
  for (let i = 0; i < n; i++) {
    const A = segs[i];
    const aix = A.b.x - A.a.x;
    const aiy = A.b.y - A.a.y;
    const ali = Math.hypot(aix, aiy);
    if (ali < tol) continue;
    const adx = aix / ali;
    const ady = aiy / ali;
    for (let j = i + 1; j < n; j++) {
      const B = segs[j];
      const bjx = B.b.x - B.a.x;
      const bjy = B.b.y - B.a.y;
      const blj = Math.hypot(bjx, bjy);
      if (blj < tol) continue;
      const bdx = bjx / blj;
      const bdy = bjy / blj;
      const cross = adx * bdy - ady * bdx;
      const rx = B.a.x - A.a.x;
      const ry = B.a.y - A.a.y;
      if (Math.abs(cross) < 1e-9) {
        // 平行：共线则互相投影端点作为切点
        const dist = Math.abs(rx * ady - ry * adx);
        if (dist > tol) continue;
        const t1 = (rx * adx + ry * ady) / ali;
        const t2 = ((B.b.x - A.a.x) * adx + (B.b.y - A.a.y) * ady) / ali;
        addCut(i, t1);
        addCut(i, t2);
        const u1 = (-rx * bdx - ry * bdy) / blj;
        const u2 = ((A.b.x - B.a.x) * bdx + (A.b.y - B.a.y) * bdy) / blj;
        addCut(j, u1);
        addCut(j, u2);
      } else {
        const t = (rx * bdy - ry * bdx) / cross;
        const u = (rx * ady - ry * adx) / cross;
        if (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) {
          addCut(i, Math.min(1, Math.max(0, t)));
          addCut(j, Math.min(1, Math.max(0, u)));
        }
      }
    }
  }
  const atoms: Atom[] = [];
  const qr = (v: number): number => Math.round(v / tol);
  for (let i = 0; i < n; i++) {
    const A = segs[i];
    const len = Math.hypot(A.b.x - A.a.x, A.b.y - A.a.y);
    if (len < tol) continue;
    const ts = [...new Set(cuts[i].map((t) => Math.round(t * 1e6) / 1e6))].sort((a, b) => a - b);
    for (let k = 0; k + 1 < ts.length; k++) {
      const t0 = ts[k];
      const t1 = ts[k + 1];
      if (t1 - t0 < 1e-7) continue;
      const a = lerp2(A.a, A.b, t0);
      const b = lerp2(A.a, A.b, t1);
      // 方向规范化：同一直线无论遍历方向如何都得到同一 lineKey（重合合并的前提）
      let dx = (A.b.x - A.a.x) / len;
      let dy = (A.b.y - A.a.y) / len;
      if (dx < -1e-12 || (Math.abs(dx) <= 1e-12 && dy < 0)) {
        dx = -dx;
        dy = -dy;
      }
      const nx = -dy;
      const ny = dx;
      const c = nx * A.a.x + ny * A.a.y;
      const lineKey = `${qr(nx)},${qr(ny)},${qr(c)}`;
      const s0 = a.x * dx + a.y * dy;
      const s1 = b.x * dx + b.y * dy;
      atoms.push({
        a,
        b,
        type: A.type,
        sa: lerp3(A.sa, A.sb, t0),
        sb: lerp3(A.sa, A.sb, t1),
        dx,
        dy,
        s: Math.min(s0, s1),
        e: Math.max(s0, s1),
        pa: s0,
        pb: s1,
        lineKey,
      });
    }
  }
  return atoms.filter((at) => at.e - at.s > tol);
}

/** 步骤2：同直线区间按优先级合并（可见 > 虚线；同级重合去重） */
function mergeCollinear(atoms: Atom[], tol: number): Atom[] {
  const groups = new Map<string, Atom[]>();
  for (const at of atoms) {
    const arr = groups.get(at.lineKey);
    if (arr) arr.push(at);
    else groups.set(at.lineKey, [at]);
  }
  const out: Atom[] = [];
  for (const group of groups.values()) {
    const positions = [...new Set(group.flatMap((g) => [g.s, g.e]))].sort((a, b) => a - b);
    let runStart = 0;
    let runType: ProjSeg['type'] | null = null;
    let runRef: Atom | null = null;
    let runEndRef: Atom | null = null;
    const flush = (end: number): void => {
      if (runType && runRef && end - runStart > tol) {
        out.push({
          ...runRef,
          s: runStart,
          e: end,
          a: proj(runRef, runStart),
          b: proj(runRef, end),
          // 3D 源点必须来自“本区间胜出者”自身（可见优先），否则会把同一条 2D 线上
          // 不同深度棱边的源点插值成一条空间中并不存在的斜线（虚实复核与三维联动都会被误导）。
          sa: srcOnAtom(runRef, runStart),
          sb: srcOnAtom(runEndRef ?? runRef, end),
        });
      }
      runType = null;
      runRef = null;
      runEndRef = null;
    };
    for (let k = 0; k + 1 < positions.length; k++) {
      const p = positions[k];
      const q = positions[k + 1];
      if (q - p < tol) continue;
      let winner: ProjSeg['type'] | null = null;
      let ref: Atom | null = null;
      for (const g of group) {
        if (g.s <= p + tol && g.e >= q - tol) {
          if (!winner || PRIORITY[g.type] > PRIORITY[winner]) {
            winner = g.type;
            ref = g;
          }
        }
      }
      if (!winner) {
        flush(p);
        runStart = q;
        continue;
      }
      if (runType !== winner) {
        flush(p);
        runStart = p;
        runType = winner;
        runRef = ref;
        runEndRef = ref;
      } else {
        runEndRef = ref;
      }
    }
    flush(positions[positions.length - 1] ?? 0);
  }
  return out;
}

function proj(at: Atom, s: number): Point2 {
  // 沿直线方向重建端点（保持法向偏移）
  const nx = -at.dy;
  const ny = at.dx;
  const c = nx * at.a.x + ny * at.a.y;
  // 解 (x,y): x*dx+y*dy=s, x*nx+y*ny=c
  return { x: s * at.dx + c * nx, y: s * at.dy + c * ny };
}

/** 合并区间的 3D 源端点：在该区间胜出原子的自身参数范围内线性取值 */
function srcOnAtom(at: Atom, s: number): Vec3 {
  const span = at.pb - at.pa;
  if (Math.abs(span) < 1e-12) return at.sa;
  const t = Math.min(1, Math.max(0, (s - at.pa) / span));
  return lerp3(at.sa, at.sb, t);
}

/** 步骤3：深度遮挡复核 + 二分边界细化 */
function reclassifyByDepth(mesh: SolidMesh, view: ViewId, atoms: Atom[], tol: number): Atom[] {
  const dir = VIEW_DIRS[view];
  const out: Atom[] = [];
  const visAt = (at: Atom, t: number): boolean => isPointVisible(mesh, lerp3(at.sa, at.sb, t), dir);
  for (const at of atoms) {
    const expect = at.type === 'visible';
    const expect0 = at.type === 'visible';
    // 探针数量随原子长度自适应：长原子中间的窄遮挡带会被 3 点探针漏掉。
    // 步长下限取原子级容差（tol*8），避免在离散曲面上产生过碎探针导致的舍入抖动。
    const span = at.e - at.s;
    const probeStride = Math.max(mesh.scale * 0.02, tol * 8);
    const nProbe = Math.max(3, Math.min(9, Math.ceil(span / probeStride) + 2));
    const probes: boolean[] = [];
    for (let k = 1; k <= nProbe; k++) probes.push(visAt(at, k / (nProbe + 1)));
    void expect0;
    if (probes.every((v) => v === expect)) {
      out.push(at);
      continue;
    }
    // 存在遮挡边界：8 等分探针 + 二分定位（确定性，容差 tol）
    const len = at.e - at.s;
    const pieces: { t0: number; t1: number; vis: boolean }[] = [];
    const N = 8;
    const vals: boolean[] = [];
    for (let k = 0; k <= N; k++) vals.push(visAt(at, k / N));
    for (let k = 0; k < N; k++) {
      const t0 = k / N;
      const t1 = (k + 1) / N;
      if (vals[k] === vals[k + 1]) {
        pieces.push({ t0, t1, vis: vals[k] });
      } else {
        // 二分找边界
        let lo = t0;
        let hi = t1;
        const vlo = vals[k];
        for (let it = 0; it < 16 && (hi - lo) * len > tol; it++) {
          const mid = (lo + hi) / 2;
          if (visAt(at, mid) === vlo) lo = mid;
          else hi = mid;
        }
        pieces.push({ t0, t1: lo, vis: vlo });
        pieces.push({ t0: hi, t1, vis: !vlo });
      }
    }
    // 合并相邻同类并输出
    pieces.sort((a, b) => a.t0 - b.t0);
    let cur: { t0: number; t1: number; vis: boolean } | null = null;
    const emitPiece = (p: { t0: number; t1: number; vis: boolean }): void => {
      if (p.t1 - p.t0 < 1e-9) return;
      const a = lerp2(at.a, at.b, p.t0);
      const b = lerp2(at.a, at.b, p.t1);
      const s = a.x * at.dx + a.y * at.dy;
      const e = b.x * at.dx + b.y * at.dy;
      out.push({
        ...at,
        a,
        b,
        sa: lerp3(at.sa, at.sb, p.t0),
        sb: lerp3(at.sa, at.sb, p.t1),
        s: Math.min(s, e),
        e: Math.max(s, e),
        type: p.vis ? 'visible' : 'hidden',
      });
    };
    for (const p of pieces) {
      if (cur && cur.vis === p.vis && p.t0 - cur.t1 < 1e-9) cur.t1 = p.t1;
      else {
        if (cur) emitPiece(cur);
        cur = { ...p };
      }
    }
    if (cur) emitPiece(cur);
  }
  return out;
}

/**
 * 步骤3.5：容差带重合抑制（GB 可见优先）。
 * 离散化曲线（96 段圆）的同位投影可能存在相位差，精确共线合并会留下微米级碎片；
 * 对隐藏折线按采样带（band）检测与可见折线的重合区间并切除，确定性区间运算。
 */
function trimHiddenBand(
  hidden: ArrangedPolyline[],
  visible: ArrangedPolyline[],
  band: number,
  spacing: number,
): ArrangedPolyline[] {
  const vsegs: { a: Point2; b: Point2 }[] = [];
  for (const pl of visible) {
    const n = pl.points.length;
    const sc = pl.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) vsegs.push({ a: pl.points[i], b: pl.points[(i + 1) % n] });
  }
  const distToVisible = (p: Point2, dir: { x: number; y: number }): number => {
    let best = Infinity;
    for (const s of vsegs) {
      const abx = s.b.x - s.a.x;
      const aby = s.b.y - s.a.y;
      const l2 = abx * abx + aby * aby;
      if (l2 <= 0) continue;
      const sl = Math.sqrt(l2);
      // 仅共线（平行）重合才抑制；角点垂直接触保留（GB）
      if (Math.abs((abx / sl) * dir.y - (aby / sl) * dir.x) > 0.25) continue;
      let t = ((p.x - s.a.x) * abx + (p.y - s.a.y) * aby) / l2;
      t = Math.max(0, Math.min(1, t));
      const d = Math.hypot(p.x - (s.a.x + abx * t), p.y - (s.a.y + aby * t));
      if (d < best) best = d;
    }
    return best;
  };
  const out: ArrangedPolyline[] = [];
  for (const pl of hidden) {
    const n = pl.points.length;
    const segCount = pl.closed ? n : n - 1;
    // 采样（含端点）
    const samples: { p: Point2; s: Vec3 }[] = [];
    for (let i = 0; i < segCount; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % n];
      const sa = pl.source[i];
      const sb = pl.source[(i + 1) % n];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const k = Math.max(1, Math.ceil(len / spacing));
      for (let j = 0; j < k; j++) {
        const t = j / k;
        samples.push({ p: lerp2(a, b, t), s: lerp3(sa, sb, t) });
      }
    }
    samples.push({ p: pl.points[n - 1], s: pl.source[n - 1] });
    const covered = samples.map((s, i) => {
      const nxt = samples[Math.min(i + 1, samples.length - 1)];
      const prv = samples[Math.max(i - 1, 0)];
      const dx = nxt.p.x - prv.p.x;
      const dy = nxt.p.y - prv.p.y;
      const l = Math.hypot(dx, dy) || 1;
      return distToVisible(s.p, { x: dx / l, y: dy / l }) < band;
    });
    if (covered.every((c) => c)) continue; // 全重合 → 省略（可见优先）
    if (covered.every((c) => !c)) {
      out.push(pl);
      continue;
    }
    let run: { p: Point2; s: Vec3 }[] = [];
    const flush = (): void => {
      if (run.length >= 2) out.push({ points: run.map((r) => r.p), closed: false, source: run.map((r) => r.s) });
      run = [];
    };
    for (let i = 0; i < samples.length; i++) {
      if (covered[i]) flush();
      else run.push(samples[i]);
    }
    flush();
  }
  return out;
}

/** 步骤4：同类型原子区间链化为折线（优先最直延续），共线简化 */
function chain(atoms: Atom[], type: ProjSeg['type'], tol: number, keyTol: number): ArrangedPolyline[] {
  const list = atoms.filter((a) => a.type === type && a.e - a.s > tol);
  const key = (p: Point2): string => `${Math.round(p.x / keyTol)},${Math.round(p.y / keyTol)}`;
  const adj = new Map<string, number[]>();
  list.forEach((at, i) => {
    for (const p of [at.a, at.b]) {
      const k = key(p);
      const arr = adj.get(k);
      if (arr) arr.push(i);
      else adj.set(k, [i]);
    }
  });
  const unused = new Set(list.map((_, i) => i));
  const out: ArrangedPolyline[] = [];
  const dirOf = (at: Atom, from: Point2): { x: number; y: number; next: Point2 } => {
    const to = key(at.a) === key(from) ? at.b : at.a;
    const dx = to.x - from.x;
    const dy = to.y - from.y;
    const l = Math.hypot(dx, dy) || 1;
    return { x: dx / l, y: dy / l, next: to };
  };
  for (const seed of [...unused].sort((a, b) => a - b)) {
    if (!unused.has(seed)) continue;
    unused.delete(seed);
    const first = list[seed];
    const pts: Point2[] = [first.a, first.b];
    const src: Vec3[] = [first.sa, first.sb];
    const extend = (forward: boolean): boolean => {
      for (;;) {
        const end = forward ? pts[pts.length - 1] : pts[0];
        const prev = forward ? pts[pts.length - 2] : pts[1];
        const ix = end.x - prev.x;
        const iy = end.y - prev.y;
        const il = Math.hypot(ix, iy) || 1;
        const cands = (adj.get(key(end)) ?? []).filter((i) => unused.has(i));
        if (cands.length === 0) return false;
        const start = forward ? pts[0] : pts[pts.length - 1];
        const closeIdx = cands.find((i) => {
          const at = list[i];
          return (key(at.a) === key(end) && key(at.b) === key(start)) || (key(at.b) === key(end) && key(at.a) === key(start));
        });
        if (closeIdx !== undefined && pts.length >= 3) {
          unused.delete(closeIdx);
          return true;
        }
        let best = cands[0];
        let bestDot = -Infinity;
        for (const i of cands) {
          const d = dirOf(list[i], end);
          const dot = (d.x * ix + d.y * iy) / il;
          if (dot > bestDot) {
            bestDot = dot;
            best = i;
          }
        }
        unused.delete(best);
        const at = list[best];
        const d = dirOf(at, end);
        const s3 = key(at.a) === key(end) ? at.sb : at.sa;
        if (forward) {
          pts.push(d.next);
          src.push(s3);
        } else {
          pts.unshift(d.next);
          src.unshift(s3);
        }
      }
    };
    const closedF = extend(true);
    const closed = closedF || extend(false);
    // 共线简化 + 相邻重复点清理
    const simp: Point2[] = [];
    const simpSrc: Vec3[] = [];
    for (let i = 0; i < pts.length; i++) {
      const last = simp[simp.length - 1];
      if (last && Math.hypot(pts[i].x - last.x, pts[i].y - last.y) < tol) continue;
      const prev = simp[simp.length - 1];
      const next = pts[i + 1];
      if (prev && next && !closed) {
        const ax = next.x - prev.x;
        const ay = next.y - prev.y;
        const bx = pts[i].x - prev.x;
        const by = pts[i].y - prev.y;
        const base = Math.hypot(ax, ay) || 1;
        if (Math.abs(ax * by - ay * bx) / base <= tol) continue;
      }
      simp.push(pts[i]);
      simpSrc.push(src[i]);
    }
    if (simp.length >= 2) {
      // 首尾相接的环恢复闭合标记
      let closedFinal = closed;
      if (!closedFinal && simp.length >= 4) {
        const f = simp[0];
        const l = simp[simp.length - 1];
        if (Math.hypot(f.x - l.x, f.y - l.y) < keyTol) {
          simp.pop();
          simpSrc.pop();
          closedFinal = true;
        }
      }
      out.push({ points: simp, closed: closedFinal, source: simpSrc });
    }
  }
  return out;
}

/** 视图级排列入口：初分线段 → 精确排列 + 深度复核 → 可见/隐藏折线 */
export function arrangeView(mesh: SolidMesh, view: ViewId, segs: ProjSeg[]): ArrangedView {
  const tol = Math.max(1e-6, mesh.scale * 1e-4);
  const keyTol = Math.max(1e-5, mesh.scale * 2e-3); // 端点邻接容差（闭合离散曲线的微米级缺口）
  let atoms = splitAtoms(segs, tol);
  // 深度复核必须在合并前：原子区间对应上游小线段，3D 弦≈弧，探针才落在真实表面上
  atoms = reclassifyByDepth(mesh, view, atoms, tol);
  atoms = atoms.filter((at) => at.e - at.s > tol); // 清除二分产生的零长原子
  atoms = mergeCollinear(atoms, tol); // 共线重合按 GB 可见优先合并 + 同级去重
  let visible = chain(atoms, 'visible', tol, keyTol);
  let hidden = chain(atoms, 'hidden', tol, keyTol);
  hidden = trimHiddenBand(hidden, visible, mesh.scale * 1.5e-3, mesh.scale * 0.01);
  const minLen = mesh.scale * 2e-3;
  const clean = (pls: ArrangedPolyline[]): ArrangedPolyline[] =>
    pls.filter((pl) => {
      let len = 0;
      const n = pl.points.length;
      const segCount = pl.closed ? n : n - 1;
      for (let i = 0; i < segCount; i++) len += Math.hypot(pl.points[(i + 1) % n].x - pl.points[i].x, pl.points[(i + 1) % n].y - pl.points[i].y);
      return len > minLen && pl.points.length >= 2;
    });
  visible = clean(visible);
  hidden = clean(hidden);
  return { visible, hidden };
}