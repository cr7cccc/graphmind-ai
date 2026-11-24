/**
 * Three.js 三维查看器：Z 轴向上，与投影坐标系一致。
 * 支持轨道控制、快速视角（正视/俯视/左视/轴测）、线框、自动旋转，
 * 以及来自同一几何源的笔画高亮（3D-2D 联动）。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { Line2 } from 'three/addons/lines/Line2.js';
import { LineMaterial } from 'three/addons/lines/LineMaterial.js';
import { LineGeometry } from 'three/addons/lines/LineGeometry.js';
import type { SolidMesh } from '../core/solid';
import { extractCreasePolylines } from '../core/edges';
import type { Vec3, ViewId } from '../core/types';

type ViewTarget = ViewId | 'iso';

const VIEW_DIRS: Record<ViewTarget, { dir: THREE.Vector3; up: THREE.Vector3 }> = {
  iso: { dir: new THREE.Vector3(1, -1.6, 1.1).normalize(), up: new THREE.Vector3(0, 0, 1) },
  front: { dir: new THREE.Vector3(0, -1, 0), up: new THREE.Vector3(0, 0, 1) },
  top: { dir: new THREE.Vector3(0, 0, 1), up: new THREE.Vector3(0, 1, 0) },
  left: { dir: new THREE.Vector3(-1, 0, 0), up: new THREE.Vector3(0, 0, 1) },
};

export class Viewer3D {
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private container: HTMLElement;
  private ro: ResizeObserver;
  private raf = 0;
  private disposed = false;

  private modelGroup = new THREE.Group();
  private highlightLine: Line2 | null = null;
  private highlightMat: LineMaterial | null = null;
  private highlightDot: THREE.Mesh | null = null;
  private grid: THREE.GridHelper | null = null;
  private axes: THREE.AxesHelper | null = null;
  private center = new THREE.Vector3();
  private fitDistance = 100;
  private tween: {
    t0: number;
    dur: number;
    fromPos: THREE.Vector3;
    toPos: THREE.Vector3;
    fromUp: THREE.Vector3;
    toUp: THREE.Vector3;
  } | null = null;

  constructor(container: HTMLElement) {
    this.container = container;
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setClearColor(0x000000, 0);
    container.appendChild(this.renderer.domElement);
    this.renderer.domElement.style.touchAction = 'none';

    this.camera = new THREE.PerspectiveCamera(40, 1, 0.1, 10000);
    this.camera.up.set(0, 0, 1);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.autoRotateSpeed = 1.2;

    const hemi = new THREE.HemisphereLight(0xffffff, 0x8899aa, 1.0);
    const key = new THREE.DirectionalLight(0xffffff, 1.6);
    key.position.set(1, -1.5, 2);
    const fill = new THREE.DirectionalLight(0xffffff, 0.5);
    fill.position.set(-1.2, 1, 0.6);
    this.scene.add(hemi, key, fill);
    this.scene.add(this.modelGroup);

    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(container);
    this.resize();
    this.loop();
  }

  private resize(): void {
    const w = this.container.clientWidth || 1;
    const h = this.container.clientHeight || 1;
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.highlightMat?.resolution.set(w, h);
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
    this.renderer.render(this.scene, this.camera);
  };

  setModel(mesh: SolidMesh, preserveView = false): void {
    const hadModel = this.modelGroup.children.length > 0;
    const oldOffset = this.camera.position.clone().sub(this.center);
    const oldUp = this.camera.up.clone();
    // 清理旧模型
    this.modelGroup.clear();
    this.clearHighlight();
    if (this.grid) {
      this.scene.remove(this.grid);
      this.grid.geometry.dispose();
      (this.grid.material as THREE.Material).dispose();
    }
    if (this.axes) {
      this.scene.remove(this.axes);
      this.axes.geometry.dispose();
      (this.axes.material as THREE.Material).dispose();
    }

    const material = new THREE.MeshStandardMaterial({
      color: 0x8fb7e8,
      metalness: 0.05,
      roughness: 0.55,
    });
    const solid = new THREE.Mesh(mesh.geometry, material);
    this.modelGroup.add(solid);

    // 折痕棱线叠加
    const creases = extractCreasePolylines(mesh);
    const segPts: number[] = [];
    for (const pl of creases) {
      const n = pl.points.length;
      const segCount = pl.closed ? n : n - 1;
      for (let i = 0; i < segCount; i++) {
        const a = pl.points[i];
        const b = pl.points[(i + 1) % n];
        segPts.push(a[0], a[1], a[2], b[0], b[1], b[2]);
      }
    }
    if (segPts.length) {
      const eg = new THREE.BufferGeometry();
      eg.setAttribute('position', new THREE.Float32BufferAttribute(segPts, 3));
      const em = new THREE.LineBasicMaterial({ color: 0x1c2b45, transparent: true, opacity: 0.55 });
      this.modelGroup.add(new THREE.LineSegments(eg, em));
    }

    const { min, max } = mesh.bbox;
    this.center.set((min[0] + max[0]) / 2, (min[1] + max[1]) / 2, (min[2] + max[2]) / 2);
    const maxDim = Math.max(max[0] - min[0], max[1] - min[1], max[2] - min[2], 1);
    this.fitDistance = (mesh.scale / 2 / Math.tan((this.camera.fov * Math.PI) / 360)) * 1.35;

    this.grid = new THREE.GridHelper(maxDim * 3, 24, 0x9db4d0, 0xc9d6e6);
    this.grid.rotation.x = Math.PI / 2;
    this.grid.position.set(this.center.x, this.center.y, min[2]);
    const gm = this.grid.material as THREE.LineBasicMaterial;
    gm.transparent = true;
    gm.opacity = 0.35;
    this.scene.add(this.grid);

    this.axes = new THREE.AxesHelper(maxDim * 0.4);
    this.axes.position.set(min[0], min[1], min[2]);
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

  setWireframe(on: boolean): void {
    this.modelGroup.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshStandardMaterial) {
        o.material.wireframe = on;
        o.material.needsUpdate = true;
      }
    });
  }

  setAutoRotate(on: boolean): void {
    this.controls.autoRotate = on;
  }

  goToView(view: ViewTarget, animate = true): void {
    const { dir, up } = VIEW_DIRS[view];
    const toPos = this.center.clone().add(dir.clone().multiplyScalar(this.fitDistance));
    if (!animate) {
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

  dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.raf);
    this.ro.disconnect();
    this.controls.dispose();
    this.clearHighlight();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}