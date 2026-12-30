import {
  Scene, OrthographicCamera, WebGLRenderer, Mesh, MeshStandardMaterial,
  HemisphereLight, DirectionalLight, EdgesGeometry, LineBasicMaterial, LineSegments, DoubleSide,
} from 'three';
import { displayGeometry } from './displayGeometry';
import type { GeometryBundle } from '../engines/spec';
import { unfoldFrame, type UnfoldPlan } from '../core/unfold';

/** 实体只在静止的空间阶段显示。投影面开始旋转前实体已经淡出，无需常驻渲染循环。 */
export function mountUnfoldSolid(host: HTMLElement, bundle: GeometryBundle, plan: UnfoldPlan, fallback: () => void) {
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, powerPreference: 'low-power' });
  if (!context) { fallback(); return; }
  let renderer: WebGLRenderer;
  try {
    renderer = new WebGLRenderer({ canvas, context, alpha: true, antialias: true });
  } catch {
    context.getExtension('WEBGL_lose_context')?.loseContext();
    fallback();
    return;
  }
  const { eye, box } = unfoldFrame(plan, 0);
  const range = Math.max(box.w, box.h) * 4;
  const camera = new OrthographicCamera(-1, 1, 1, -1, .01, 2*range);
  camera.up.set(0,0,1);
  camera.position.set(...eye).multiplyScalar(range);
  camera.lookAt(0,0,0);
  const scene = new Scene();
  // 单独持有渲染资源，关闭时不销毁工作台和几何缓存共享的 BufferGeometry。
  const geometry = displayGeometry(bundle.mesh.geometry);
  const material = new MeshStandardMaterial({
    color: 0x91b5dc, roughness: .54, metalness: .13, side: DoubleSide,
    polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
  });
  const part = new Mesh(geometry, material);
  part.position.set(...plan.offset);
  const outline = new LineSegments(
    new EdgesGeometry(geometry, 28),
    new LineBasicMaterial({ color: 0x1c3e67, transparent: true, opacity: .72 }),
  );
  part.add(outline);
  const key = new DirectionalLight(0xfff8f0, 2.2);
  key.position.set(-2, -5, 7);
  const rim = new DirectionalLight(0xc9deff, 1.8);
  rim.position.set(4, 2, 2);
  scene.add(part, new HemisphereLight(0xf2f8ff, 0x859ab3, 1.2), key, rim);

  // 与 SVG 的 xMidYMid meet 严格对齐；仅在尺寸变化时重绘。
  function render() {
    const { width, height } = host.getBoundingClientRect();
    if (width < 1 || height < 1 || context!.isContextLost()) return;
    const scale = Math.max(box.w/width, box.h/height);
    const cx = box.x + box.w/2 - plan.pivot.x, cy = plan.pivot.y - box.y - box.h/2;
    camera.left = cx - scale*width/2;
    camera.right = cx + scale*width/2;
    camera.top = cy + scale*height/2;
    camera.bottom = cy - scale*height/2;
    camera.updateProjectionMatrix();
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(width, height, false);
    renderer.render(scene, camera);
  }
  const observer = new ResizeObserver(render);
  canvas.addEventListener('webglcontextlost', fallback);
  host.append(canvas);
  observer.observe(host);
  render();
  return () => {
    observer.disconnect();
    canvas.removeEventListener('webglcontextlost', fallback);
    outline.geometry.dispose();
    outline.material.dispose();
    material.dispose();
    geometry.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
}
