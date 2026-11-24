/**
 * 浏览器内几何自检：对当前统一几何源运行真实数学断言，逐项返回通过/失败。
 * 与 Node 单元测试同源逻辑，供"运行几何自检"按钮即时验证。
 */
import type { Drawing2D } from './types';
import { meshVolume, type SolidMesh } from './solid';

export interface SelfTestResult {
  name: string;
  pass: boolean;
  detail: string;
}

export function runSelfTest(mesh: SolidMesh, drawing: Drawing2D): SelfTestResult[] {
  const out: SelfTestResult[] = [];

  // 1. 水密性
  const deg = new Map<string, number>();
  const t = mesh.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const tri = [t[i], t[i + 1], t[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e], b = tri[(e + 1) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      deg.set(key, (deg.get(key) ?? 0) + 1);
    }
  }
  let open = 0;
  for (const n of deg.values()) if (n !== 2) open++;
  out.push({ name: '网格水密（所有边度 = 2）', pass: open === 0, detail: `${deg.size} 条边，开放边 ${open}` });

  // 2. 体积为正
  const vol = meshVolume(mesh);
  out.push({ name: '实体体积为正', pass: vol > 1e-6, detail: `V = ${vol.toFixed(1)} mm³` });

  // 3-5. 三等关系
  const { front, top, left } = drawing.views;
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  out.push({ name: '长对正（主 = 俯）', pass: eq(front.w, top.w), detail: `${front.w.toFixed(2)} = ${top.w.toFixed(2)}` });
  out.push({ name: '高平齐（主 = 左）', pass: eq(front.h, left.h), detail: `${front.h.toFixed(2)} = ${left.h.toFixed(2)}` });
  out.push({ name: '宽相等（俯高 = 左宽）', pass: eq(top.h, left.w), detail: `${top.h.toFixed(2)} = ${left.w.toFixed(2)}` });

  // 6. 各视图有可见轮廓
  const visCount = (v: string) => drawing.strokes.filter((s) => s.view === v && s.type === 'visible').length;
  const allVis = visCount('front') > 0 && visCount('top') > 0 && visCount('left') > 0;
  out.push({ name: '三视图均含可见轮廓', pass: allVis, detail: `主${visCount('front')} / 俯${visCount('top')} / 左${visCount('left')} 笔` });

  // 7. 笔画顺序合规
  const rank = { center: 0, visible: 1, hidden: 2 } as const;
  const types = drawing.order.map((id) => drawing.strokes.find((s) => s.id === id)!.type);
  let orderOK = true;
  for (let i = 1; i < types.length; i++) if (rank[types[i]] < rank[types[i - 1]]) orderOK = false;
  out.push({ name: '逐笔顺序（中心线→可见→虚线）', pass: orderOK, detail: `${types.length} 笔` });

  return out;
}