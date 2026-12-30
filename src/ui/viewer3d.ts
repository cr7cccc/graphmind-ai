/**
 * Three.js 三维查看器（阶段04 升级）：Z 轴向上，与投影坐标系一致。
 * 几何唯一来源：GeometryEngine 派生的 SolidMesh（解析图元或阶段03 单元复体），
 * 本类不持有任何独立模型数据。
 *
 * 能力：轨道旋转 / 滚轮与双指捏合缩放 / 右键与双指平移 / 视角复位；
 * 主视·俯视·左视·等轴测切换；实体·线框·透明三种显示；透视/正交相机切换；
 * 坐标轴·方向指示器（角落三轴架）·网格开关；可见棱边强调（Line2 粗折痕线）；
 * 单击拾取几何面、Shift+单击拾取最近棱边并高亮；模型切换资源释放；
 * 窗口缩放自适应；WebGL 上下文丢失回调（供 UI 降级到二维学习）。
 */
import * as THREE from 'three';
import { CREASE_ANGLE, displayGeometry } from './displayGeometry';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import type { SolidMesh } from '../core/solid';
import { extractCreasePolylines } from '../core/edges';
import type { Vec3, ViewId } from '../core/types';

type ViewTarget = ViewId | 'iso';
export type DisplayMode = 'solid' | 'wireframe' | 'transparent';
export type CameraMode = 'perspective' | 'orthographic';

export interface PickResult {
  kind: 'face' | 'edge';
  label: string;
  detail: string;
}

const VIEW_DIRS: Record<ViewTarget, { dir: THREE.Vector3; up: THREE.Vector3 }> = {
  iso: { dir: new THREE.Vector3(1, -1.6, 1.1).normalize(), up: new THREE.Vector3(0, 0, 1) },
  front: { dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1) },
  top: { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
  left: { dir: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 0, 1) },
};

const CREASE_COS = Math.cos(CREASE_ANGLE);
const BASE_FOV = 40;
const TAN_HALF = Math.tan(BASE_FOV * Math.PI / 360);
const AXIS_NAMES = ['X（长）', 'Y（宽）', 'Z（高）'];

interface FaceGroup {
  triangles: number[];
  normal: THREE.Vector3;
  area: number;
  planar: boolean;
}

export class Viewer3D {
  onPick: (p: PickResult | null) => void = () => {};
  onContextLost: () => void = () => {};

  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private persp: THREE.PerspectiveCamera;
  private ortho: THREE.OrthographicCamera;
  private camera: THREE.PerspectiveCamera | THREE.OrthographicCamera;
  private cameraMode: CameraMode = 'perspective';
  private controls: OrbitControls;
  private container: HTMLElement;
  private ro: ResizeObserver;
  private visibility?: IntersectionObserver;
  private visible = true;
  private suspended = false;
  private raf = 0;
  private disposed = false;

  private modelGroup = new THREE.Group();
  private solid: THREE.Mesh | null = null;
  private solidMat: THREE.MeshStandardMaterial | null = null;
  private displayMode: DisplayMode = 'solid';
  private creaseLines: Line2[] = [];
  private creaseMats: LineMaterial[] = [];
  private creasePolylines: { points: Vec3[]; closed: boolean }[] = [];
  private faceGroups: FaceGroup[] = [];
  private triToGroup: Int32Array = new Int32Array(0);
  private selMesh: THREE.Mesh | null = null;
  private selLine: Line2 | null = null;
  private selMat: LineMaterial | null = null;
  private highlightLine: Line2 | null = null;
  private highlightMat: LineMaterial | null = null;
  private highlightDot: THREE.Mesh | null = null;
  private grid: THREE.GridHelper | null = null;
  private axes: THREE.AxesHelper | null = null;
  private gridVisible = true;
  private axesVisible = true;
  private center = new THREE.Vector3();
  private fitDistance = 100;
  private orthoHalfH = 50;
  private tween: {
    t0: number;
    dur: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromUp: THREE.Vector3;
    toUp: THREE.Vector3;
  } | null = null;
  private downPos: { x: number; y: number } | null = null;
  private owned: { dispose: () => void }[] = [];

  // 角落方向指示器（三轴架，随主相机姿态同步）
  private triadScene = new THREE.Scene();
  private triadCamera = new THREE.OrthographicCamera(-1.6, 1.6, 1.6, -1.6, 0.1, 20);

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.autoClear = false;
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';

    this.persp = new THREE.PerspectiveCamera(BASE_FOV, 1, 0.1, 10000);
    this.persp.up.set(0, 0, 1);
    this.ortho = new THREE.OrthographicCamera(-50, 50, 50, -50, 0.1, 10000);
    this.ortho.up.set(0, 0, 1);
    this.camera = this.persp;

    this.controls = this.makeControls(this.persp);

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.0);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -1.5, 2);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1.2, 1, 0.6);
    this.scene.add(hemi, key, fill);
    this.scene.add(this.modelGroup);

    this.buildTriad();

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.onContextLost();
    });
    this.renderer.domElement.addEventListener('pointerdown', (e) => {
      this.downPos = { x: e.clientX, y: e.clientY };
    });
    this.renderer.domElement.addEventListener('pointerup', (e) => {
      const d = this.downPos;
      this.downPos = null;
      if (!d || e.button !== 0) return;
      if (Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return; // 拖动不算拾取
      this.pick(e.clientX, e.clientY, e.shiftKey);
    });

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    // Keep the camera and selection alive when scrolled out of view, but do
    // not continue to submit GPU work for an invisible canvas.
    if (typeof IntersectionObserver === 'undefined') {
      this.loop();
    } else {
      this.visibility = new IntersectionObserver(entries => {
        if (this.disposed) return;
        this.visible = entries[entries.length - 1].isIntersecting;
        this.syncLoop();
      });
      this.visibility.observe(container);
    }
  }

  setSuspended(suspended: boolean) {
    this.suspended = suspended;
    this.syncLoop();
  }

  private syncLoop() {
    if (this.disposed) return;
    if (!this.visible || this.suspended) {
      cancelAnimationFrame(this.raf);
      this.raf = 0;
    } else if (!this.raf) this.loop();
  }

  private makeControls(cam: THREE.Camera): OrbitControls {
    const c = new OrbitControls(cam, this.renderer.domElement);
    c.enableDamping = true;
    c.dampingFactor = 0.08;
    c.autoRotateSpeed = 1.2;
    c.mouseButtons = { LEFT: THREE.MOUSE.ROTATE, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.PAN };
    c.touches = { ONE: THREE.TOUCH.ROTATE, TWO: THREE.TOUCH.DOLLY_PAN };
    return c;
  }

  private buildTriad(): void {
    const mk = (dir: THREE.Vector3, color: number): void => {
      const g = new THREE.CylinderGeometry(0.045, 0.045, 1, 8);
      const m = new THREE.MeshBasicMaterial({ color });
      const shaft = new THREE.Mesh(g, m);
      shaft.position.copy(dir.clone().multiplyScalar(0.5));
      shaft.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
      const cg = new THREE.ConeGeometry(0.13, 0.32, 12);
      const tip = new THREE.Mesh(cg, m);
      tip.position.copy(dir.clone().multiplyScalar(1.12));
      tip.quaternion.copy(shaft.quaternion);
      this.triadScene.add(shaft, tip);
      this.owned.push(g, cg, m);
    };
    mk(new THREE.Vector3(1, 0, 0), 0xd0453c); // X 红
    mk(new THREE.Vector3(0, 1, 0), 0x2f9e63); // Y 绿
    mk(new THREE.Vector3(0, 0, 1), 0x3b6fd4); // Z 蓝
    const og = new THREE.SphereGeometry(0.09, 12, 10);
    const om = new THREE.MeshBasicMaterial({ color: 0x5b6472 });
    this.triadScene.add(new THREE.Mesh(og, om));
    this.owned.push(og, om);
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    const aspect = w / h;
    // 保持用户的缩放，在纵向窄视口扩大垂直视野，给模型左右留出边距。
    const adjust = Math.max(1, .86 / aspect);
    this.persp.aspect = aspect;
    this.persp.fov = 360 / Math.PI * Math.atan(TAN_HALF*adjust);
    this.persp.updateProjectionMatrix();
    this.ortho.left = -this.orthoHalfH * aspect * adjust;
    this.ortho.right = this.orthoHalfH * aspect * adjust;
    this.ortho.top = this.orthoHalfH * adjust;
    this.ortho.bottom = -this.orthoHalfH * adjust;
    this.ortho.updateProjectionMatrix();
    for (const m of [...this.creaseMats, this.highlightMat, this.selMat]) m?.resolution.set(w, h);
  }

  private loop = (): void => {
    if (this.disposed) return;
    this.raf = requestAnimationFrame(this.loop);
    if (this.tween) {
      const k = Math.min(1, (performance.now() - this.tween.t0) / this.tween.dur);
      const e = 1 - Math.pow(1 - k, 3);
      this.camera.position.lerpVectors(this.tween.fromPos, this.tween.toPos, e);
      this.camera.up.lerpVectors(this.tween.fromUp, this.tween.toUp, e).normalize();
      if (k >= 1) this.tween = null;
    }
    this.controls.update();
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.clear();
    this.renderer.setViewport(0, 0, w, h);
    this.renderer.setScissorTest(false);
    this.renderer.render(this.scene, this.camera);
    // 角落方向指示器
    const size = Math.max(56, Math.min(96, Math.round(Math.min(w, h) * 0.22)));
    const pad = 8;
    this.renderer.setScissorTest(true);
    this.renderer.setViewport(w - size - pad, pad, size, size);
    this.renderer.setScissor(w - size - pad, pad, size, size);
    this.renderer.clearDepth();
    this.triadCamera.position.set(0, 0, 6).applyQuaternion(this.camera.quaternion);
    this.triadCamera.up.set(0, 1, 0).applyQuaternion(this.camera.quaternion);
    this.triadCamera.lookAt(0, 0, 0);
    this.renderer.render(this.triadScene, this.triadCamera);
    this.renderer.setScissorTest(false);
    this.renderer.setViewport(0, 0, w, h);
  };

  /** 释放模型相关 GPU 资源（不释放 bundle 拥有的 geometry） */
  private clearModel(): void {
    this.clearSelection();
    this.clearHighlight();
    for (const l of this.creaseLines) {
      this.scene.remove(l);
      l.geometry.dispose();
    }
    for (const m of this.creaseMats) m.dispose();
    this.creaseLines = [];
    this.creaseMats = [];
    if (this.solid) {
      this.modelGroup.remove(this.solid);
      this.solid.geometry.dispose();
      this.solid = null;
    }
    this.solidMat?.dispose();
    this.solidMat = null;
    this.modelGroup.clear();
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
      this.grid = null;
    }
    if (this.axes) {
      this.scene.remove(this.axes);
      this.axes.geometry.dispose();
      (this.axes.material as THREE.Material).dispose();
      this.axes = null;
    }
    this.faceGroups = [];
    this.triToGroup = new Int32Array(0);
    this.creasePolylines = [];
  }

  setModel(mesh: SolidMesh, preserveView = false): void {
    const hadModel = this.solid !== null;
    this.cancelMotion();
    const oldOffset = this.camera.position.clone().sub(this.controls.target);
    const oldUp = this.camera.up.clone();
    this.clearModel();

    this.solidMat = new THREE.MeshStandardMaterial({ color: 0xa8b8ce, metalness: 0.18, roughness: 0.48 });
    this.solid = new THREE.Mesh(displayGeometry(mesh.geometry), this.solidMat);
    this.modelGroup.add(this.solid);
    this.applyDisplayMode();

    // 可见棱边强调：折痕折线 → Line2 粗线
    this.creasePolylines = extractCreasePolylines(mesh).map((pl) => ({ points: pl.points, closed: pl.closed }));
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    for (const pl of this.creasePolylines) {
      const pts = pl.closed ? [...pl.points, pl.points[0]] : pl.points;
      if (pts.length < 2) continue;
      const flat: number[] = [];
      for (const p of pts) flat.push(p[0], p[1], p[2]);
      const geo = new LineGeometry();
      geo.setPositions(flat);
      const mat = new LineMaterial({ color: 0x16233c, linewidth: 2.0, transparent: true, opacity: 0.9 });
      mat.resolution.set(w, h);
      const line = new Line2(geo, mat);
      line.computeLineDistances();
      this.modelGroup.add(line);
      this.creaseLines.push(line);
      this.creaseMats.push(mat);
    }

    this.computeFaceGroups(mesh);

    const { min, max } = mesh.bbox;
    this.center.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const maxDim = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1);
    this.fitDistance = (mesh.scale / 2 / TAN_HALF) * 1.35;
    this.orthoHalfH = this.fitDistance * TAN_HALF;
    this.resize();

    this.grid = new THREE.GridHelper(maxDim * 3, 24, 0x9db4d0, 0xc9d6e6);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.set(this.center.x, this.center.y, min[2]);
    const gm = this.grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.35;
    this.grid.visible = this.gridVisible;
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(maxDim * 0.4);
    this.axes.position.set(min[0], min[1], min[2]);
    this.axes.visible = this.axesVisible;
    this.scene.add(this.axes);

    this.controls.target.copy(this.center);
    if (preserveView && hadModel && oldOffset.lengthSq() > 1e-9) {
      const dir = oldOffset.normalize();
      this.camera.position.copy(this.center).add(dir.multiplyScalar(this.fitDistance));
      this.camera.up.copy(oldUp);
      this.camera.lookAt(this.center);
      this.controls.update();
    } else {
      this.goToView('iso', false);
    }
  }

  /**  smooth 连通面片分组：相邻三角形法向夹角 < 25° 归为同一几何面（平面/曲面片） */
  private computeFaceGroups(mesh: SolidMesh): void {
    const t = mesh.triangles;
    const p = mesh.positions;
    const nTri = t.length / 3;
    const normals: THREE.Vector3[] = [];
    const areas: number[] = [];
    for (let i = 0; i < nTri; i++) {
      const a = t[i * 3] * 3, b = t[i * 3 + 1] * 3, c = t[i * 3 + 2] * 3;
      const u = new THREE.Vector3(p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]);
      const v = new THREE.Vector3(p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]);
      const n = u.clone().cross(v);
      areas.push(n.length() / 2);
      normals.push(n.normalize());
    }
    const edgeMap = new Map<string, number[]>();
    for (let i = 0; i < nTri; i++) {
      for (let e = 0; e < 3; e++) {
        const a = t[i * 3 + e];
        const b = t[i * 3 + ((e + 1) % 3)];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        const arr = edgeMap.get(key);
        if (arr) arr.push(i);
        else edgeMap.set(key, [i]);
      }
    }
    const groupOf = new Int32Array(nTri).fill(-1);
    const groups: FaceGroup[] = [];
    for (let seed = 0; seed < nTri; seed++) {
      if (groupOf[seed] >= 0) continue;
      const gid = groups.length;
      const tris: number[] = [];
      const stack = [seed];
      groupOf[seed] = gid;
      let area = 0;
      const nsum = new THREE.Vector3();
      let maxDev = 0;
      while (stack.length) {
        const i = stack.pop()!;
        tris.push(i);
        area += areas[i];
        nsum.add(normals[i].clone().multiplyScalar(areas[i]));
        for (let e = 0; e < 3; e++) {
          const a = t[i * 3 + e];
          const b = t[i * 3 + ((e + 1) % 3)];
          const key = a < b ? `${a}_${b}` : `${b}_${a}`;
          for (const nb of edgeMap.get(key) ?? []) {
            if (groupOf[nb] >= 0) continue;
            if (normals[i].dot(normals[nb]) < CREASE_COS) continue;
            groupOf[nb] = gid;
            stack.push(nb);
          }
        }
      }
      const nrm = nsum.normalize();
      for (const i of tris) maxDev = Math.max(maxDev, 1 - normals[i].dot(nrm));
      groups.push({ triangles: tris, normal: nrm, area, planar: maxDev < 1e-6 });
    }
    this.faceGroups = groups;
    this.triToGroup = groupOf;
  }

  private applyDisplayMode(): void {
    if (!this.solidMat) return;
    const m = this.solidMat;
    m.wireframe = this.displayMode === 'wireframe';
    m.transparent = this.displayMode === 'transparent';
    m.opacity = this.displayMode === 'transparent' ? 0.32 : 1;
    m.depthWrite = this.displayMode !== 'transparent';
    m.side = this.displayMode === 'transparent' ? THREE.DoubleSide : THREE.FrontSide;
    m.needsUpdate = true;
  }

  setDisplayMode(mode: DisplayMode): void {
    this.displayMode = mode;
    this.applyDisplayMode();
  }

  setCameraMode(mode: CameraMode): void {
    if (mode === this.cameraMode) return;
    this.cancelMotion();
    const target = this.controls.target.clone();
    const pos = this.camera.position.clone();
    const up = this.camera.up.clone();
    const auto = this.controls.autoRotate;
    this.controls.dispose();
    if (mode === 'orthographic') {
      const dist = pos.distanceTo(target) || this.fitDistance;
      this.orthoHalfH = dist * TAN_HALF;
      this.ortho.zoom = 1;
      this.camera = this.ortho;
    } else {
      const distance = this.orthoHalfH / (this.ortho.zoom * TAN_HALF);
      pos.sub(target).setLength(distance).add(target);
      this.camera = this.persp;
    }
    this.camera.position.copy(pos);
    this.camera.up.copy(up);
    this.cameraMode = mode;
    this.controls = this.makeControls(this.camera);
    this.controls.target.copy(target);
    this.controls.autoRotate = auto;
    this.resize();
    this.controls.update();
  }

  getCameraMode(): CameraMode {
    return this.cameraMode;
  }

  setGridVisible(on: boolean): void {
    this.gridVisible = on;
    if (this.grid) this.grid.visible = on;
  }

  setAxesVisible(on: boolean): void {
    this.axesVisible = on;
    if (this.axes) this.axes.visible = on;
  }

  setWireframe(on: boolean): void {
    this.setDisplayMode(on ? 'wireframe' : 'solid');
  }

  setAutoRotate(on: boolean): void {
    this.controls.autoRotate = on;
  }

  /** 清除未结束的视角动画和 OrbitControls 残余平移/旋转量。 */
  private cancelMotion() {
    this.tween = null;
    const { autoRotate, enableDamping } = this.controls;
    this.controls.autoRotate = false;
    this.controls.enableDamping = false;
    this.controls.update();
    this.controls.enableDamping = enableDamping;
    this.controls.autoRotate = autoRotate;
  }

  goToView(view: ViewTarget, animate = true): void {
    this.cancelMotion();
    this.controls.target.copy(this.center);
    this.ortho.zoom = 1;
    this.orthoHalfH = this.fitDistance * TAN_HALF;
    this.resize();
    const { dir, up } = VIEW_DIRS[view];
    const toPos = this.center.clone().add(dir.clone().multiplyScalar(this.fitDistance));
    if (!animate || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      this.camera.position.copy(toPos);
      this.camera.up.copy(up);
      this.camera.lookAt(this.center);
      this.controls.update();
      return;
    }
    this.tween = {
      t0: performance.now(),
      dur: 420,
      fromPos: this.camera.position.clone(),
      toPos,
      fromUp: this.camera.up.clone(),
      toUp: up.clone(),
    };
  }

  /** 单击拾取面 / Shift+单击拾取最近棱边 */
  pick(clientX: number, clientY: number, edgeMode: boolean): void {
    if (!this.solid) return;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(
      ((clientX - rect.left) / rect.width) * 2 - 1,
      -((clientY - rect.top) / rect.height) * 2 + 1,
    );
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, this.camera);
    const hits = ray.intersectObject(this.solid, false);
    const hit = hits[0];
    const faceIndex = hit?.faceIndex;
    if (!hit || faceIndex === undefined || faceIndex === null) {
      this.clearSelection();
      this.onPick(null);
      return;
    }
    if (edgeMode) {
      const near = this.nearestCrease(hit.point);
      if (near) {
        this.highlightEdge(near.points);
        const pts = near.points;
        let len = 0;
        for (let i = 0; i + 1 < pts.length; i++) {
          len += Math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1], pts[i + 1][2] - pts[i][2]);
        }
        const a = pts[0];
        const b = pts[pts.length - 1];
        this.onPick({
          kind: 'edge',
          label: `棱边 · 长 ${len.toFixed(1)} mm`,
          detail: `(${a.map((v) => v.toFixed(0)).join(', ')}) → (${b.map((v) => v.toFixed(0)).join(', ')}) mm`,
        });
        return;
      }
    }
    const gid = this.triToGroup[faceIndex];
    const group = this.faceGroups[gid];
    if (!group) return;
    this.highlightFace(group);
    const n = group.normal;
    const axis = Math.abs(n.x) > 0.99 ? 0 : Math.abs(n.y) > 0.99 ? 1 : Math.abs(n.z) > 0.99 ? 2 : -1;
    const label = group.planar
      ? `平面 · 法向 ${axis >= 0 ? AXIS_NAMES[axis] : `(${n.x.toFixed(2)}, ${n.y.toFixed(2)}, ${n.z.toFixed(2)})`}`
      : '曲面片（光滑连通）';
    this.onPick({
      kind: 'face',
      label,
      detail: `面积 ${group.area.toFixed(0)} mm² · ${group.triangles.length} 个三角面`,
    });
  }

  private nearestCrease(point: THREE.Vector3): { points: Vec3[] } | null {
    const tol = this.fitDistance * 0.02;
    let best: { points: Vec3[] } | null = null;
    let bestD = tol;
    const v = new THREE.Vector3();
    for (const pl of this.creasePolylines) {
      const n = pl.points.length;
      const segs = pl.closed ? n : n - 1;
      for (let i = 0; i < segs; i++) {
        const a = pl.points[i];
        const b = pl.points[(i + 1) % n];
        const ab = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
        const ap = new THREE.Vector3(point.x - a[0], point.y - a[1], point.z - a[2]);
        const t = Math.max(0, Math.min(1, ap.dot(ab) / (ab.lengthSq() || 1)));
        v.set(a[0] + ab.x * t, a[1] + ab.y * t, a[2] + ab.z * t);
        const d = v.distanceTo(point);
        if (d < bestD) {
          bestD = d;
          best = { points: [a, b] }; // 单条真实棱边段（非整条链化折线）
        }
      }
    }
    return best;
  }

  private highlightFace(group: FaceGroup): void {
    this.clearSelection();
    if (!this.solid) return;
    const src = this.solid.geometry.getAttribute('position') as THREE.BufferAttribute;
    const idx = this.solid.geometry.getIndex();
    const pos: number[] = [];
    for (const ti of group.triangles) {
      for (let k = 0; k < 3; k++) {
        const vi = idx ? idx.getX(ti * 3 + k) : ti * 3 + k;
        pos.push(src.getX(vi), src.getY(vi), src.getZ(vi));
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    const mat = new THREE.MeshBasicMaterial({
      color: 0xe0452c,
      transparent: true,
      opacity: 0.45,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.selMesh = new THREE.Mesh(geo, mat);
    this.selMesh.renderOrder = 5;
    this.scene.add(this.selMesh);
  }

  private highlightEdge(points: Vec3[]): void {
    this.clearSelection();
    const flat: number[] = [];
    for (const p of points) flat.push(p[0], p[1], p[2]);
    const geo = new LineGeometry();
    geo.setPositions(flat);
    this.selMat = new LineMaterial({ color: 0xe0452c, linewidth: 4, transparent: true, opacity: 0.95, depthTest: false });
    this.selMat.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.selLine = new Line2(geo, this.selMat);
    this.selLine.renderOrder = 10;
    this.scene.add(this.selLine);
  }

  clearSelection(): void {
    if (this.selMesh) {
      this.scene.remove(this.selMesh);
      this.selMesh.geometry.dispose();
      (this.selMesh.material as THREE.Material).dispose();
      this.selMesh = null;
    }
    if (this.selLine) {
      this.scene.remove(this.selLine);
      this.selLine.geometry.dispose();
      this.selMat?.dispose();
      this.selLine = null;
      this.selMat = null;
    }
  }

  /** 高亮来自同一几何源的 3D 点列（笔画联动）；单点显示标记球 */
  highlight(points: Vec3[] | null): void {
    this.clearHighlight();
    if (!points || points.length === 0) return;
    if (points.length === 1) {
      const r = Math.max(0.6, this.fitDistance * 0.012);
      const g = new THREE.SphereGeometry(r, 16, 12);
      const m = new THREE.MeshBasicMaterial({ color: 0xe0452c });
      this.highlightDot = new THREE.Mesh(g, m);
      this.highlightDot.position.set(points[0][0], points[0][1], points[0][2]);
      this.scene.add(this.highlightDot);
      return;
    }
    const flat: number[] = [];
    for (const p of points) flat.push(p[0], p[1], p[2]);
    const geo = new LineGeometry();
    geo.setPositions(flat);
    this.highlightMat = new LineMaterial({
      color: 0xe0452c,
      linewidth: 3.5,
      transparent: true,
      opacity: 0.95,
      depthTest: false,
    });
    this.highlightMat.resolution.set(this.container.clientWidth || 1, this.container.clientHeight || 1);
    this.highlightLine = new Line2(geo, this.highlightMat);
    this.highlightLine.renderOrder = 10;
    this.scene.add(this.highlightLine);
  }

  private clearHighlight(): void {
    if (this.highlightLine) {
      this.scene.remove(this.highlightLine);
      this.highlightLine.geometry.dispose();
      this.highlightMat?.dispose();
      this.highlightLine = null;
      this.highlightMat = null;
    }
    if (this.highlightDot) {
      this.scene.remove(this.highlightDot);
      this.highlightDot.geometry.dispose();
      (this.highlightDot.material as THREE.Material).dispose();
      this.highlightDot = null;
    }
  }

  /** 世界坐标 → 客户端屏幕坐标（供拾取测试与标注复用） */
  projectToScreen(p: Vec3): { x: number; y: number } {
    const v = new THREE.Vector3(p[0], p[1], p[2]).project(this.camera);
    const rect = this.renderer.domElement.getBoundingClientRect();
    return {
      x: rect.left + ((v.x + 1) / 2) * rect.width,
      y: rect.top + ((1 - v.y) / 2) * rect.height,
    };
  }

  /** 诊断：当前 GPU 几何/纹理计数（连续加载泄漏检查用） */
  memoryInfo(): { geometries: number; textures: number } {
    return { geometries: this.renderer.info.memory.geometries, textures: this.renderer.info.memory.textures };
  }

  /** 诊断：相机/显示/交互状态快照（供开发环境自动化交互测试读取） */
  debugState(): {
    cameraMode: CameraMode;
    cameraType: string;
    displayMode: DisplayMode;
    position: number[];
    quaternion: number[];
    target: number[];
    gridVisible: boolean;
    axesVisible: boolean;
    autoRotate: boolean;
    faceGroupCount: number;
    creaseCount: number;
    hasSelection: boolean;
    opacity: number;
    wireframe: boolean;
  } {
    return {
      cameraMode: this.cameraMode,
      cameraType: this.camera.type,
      displayMode: this.displayMode,
      position: this.camera.position.toArray(),
      quaternion: this.camera.quaternion.toArray(),
      target: this.controls.target.toArray(),
      gridVisible: this.gridVisible,
      axesVisible: this.axesVisible,
      autoRotate: this.controls.autoRotate,
      faceGroupCount: this.faceGroups.length,
      creaseCount: this.creaseLines.length,
      hasSelection: this.selMesh !== null || this.selLine !== null,
      opacity: this.solidMat?.opacity ?? 1,
      wireframe: this.solidMat?.wireframe ?? false,
    };
  }

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.visibility?.disconnect();
    this.ro.disconnect();
    this.controls.dispose();
    this.clearModel();
    for (const o of this.owned) o.dispose();
    this.owned = [];
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
