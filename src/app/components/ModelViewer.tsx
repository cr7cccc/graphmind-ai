/**
 * ModelViewer — ModelViewer 模块的 React 封装（阶段04）。
 * 内部持有框架无关的 Viewer3D 实例（src/ui/viewer3d.ts），负责生命周期挂载/释放、
 * 显示模式（实体/线框/透明）、透视/正交相机、网格/坐标轴、面/棱边拾取回调、
 * 3D-2D 联动高亮。WebGL 不可用或上下文丢失时真实降级：明确提示 + 二维学习入口。
 */
import { memo, useEffect, useRef, useState } from 'react';
import { Viewer3D, type CameraMode, type DisplayMode, type PickResult } from '../../ui/viewer3d';
import type { SolidMesh, Vec3 } from '../../engines/spec';

interface Props {
  mesh: SolidMesh | null;
  /** 参数微调时保留视角；换模型/换题时复位 */
  preserveView: boolean;
  suspended?: boolean;
  displayMode: DisplayMode;
  cameraMode: CameraMode;
  gridVisible: boolean;
  axesVisible: boolean;
  autorotate: boolean;
  /** 3D-2D 联动高亮（来自同一几何源的笔画 3D 点列） */
  highlightPoints: Vec3[] | null;
  onReady?: (viewer: Viewer3D | null) => void;
  onPick?: (p: PickResult | null) => void;
  /** WebGL 降级时跳转二维学习入口 */
  onUse2D?: () => void;
}

function ModelViewerImpl({
  mesh,
  preserveView,
  suspended,
  displayMode,
  cameraMode,
  gridVisible,
  axesVisible,
  autorotate,
  highlightPoints,
  onReady,
  onPick,
  onUse2D,
}: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer3D | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const pickRef = useRef(onPick);
  pickRef.current = onPick;
  const preserveRef = useRef(preserveView);
  preserveRef.current = preserveView;

  // 挂载 / 释放
  useEffect(() => {
    if (!containerRef.current) return;
    let viewer: Viewer3D | null = null;
    try {
      viewer = new Viewer3D(containerRef.current);
      viewer.onPick = (p) => pickRef.current?.(p);
      viewer.onContextLost = () => setWebglFailed(true);
      viewerRef.current = viewer;
      // 仅开发环境的 QA 钩子：供自动化交互测试读取相机/显示/资源状态（生产构建不含）
      if (import.meta.env.DEV) {
        (window as unknown as { __GM_VIEWER__?: Viewer3D }).__GM_VIEWER__ = viewer;
      }
      readyRef.current?.(viewer);
    } catch {
      setWebglFailed(true);
      readyRef.current?.(null);
    }
    return () => {
      viewer?.dispose();
      viewerRef.current = null;
      if (import.meta.env.DEV) {
        delete (window as unknown as { __GM_VIEWER__?: Viewer3D }).__GM_VIEWER__;
      }
    };
  }, []);

  // 模型更新（preserveView 由父级依据变更来源传入：参数微调 true / 换模型 false）
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !mesh) return;
    viewer.setModel(mesh, preserveRef.current);
  }, [mesh]);

  useEffect(() => {
    viewerRef.current?.setSuspended(!mesh || !!suspended || webglFailed);
  }, [mesh, suspended, webglFailed]);

  useEffect(() => {
    viewerRef.current?.setDisplayMode(displayMode);
  }, [displayMode, mesh]);

  useEffect(() => {
    viewerRef.current?.setCameraMode(cameraMode);
  }, [cameraMode, mesh]);

  useEffect(() => {
    viewerRef.current?.setGridVisible(gridVisible);
  }, [gridVisible, mesh]);

  useEffect(() => {
    viewerRef.current?.setAxesVisible(axesVisible);
  }, [axesVisible, mesh]);

  useEffect(() => {
    viewerRef.current?.setAutoRotate(autorotate);
  }, [autorotate]);

  useEffect(() => {
    viewerRef.current?.highlight(highlightPoints);
  }, [highlightPoints]);

  return (
    <div className="viewer3d" aria-busy={!mesh} ref={containerRef} aria-label="三维模型视图">
      {webglFailed && (
        <div className="viewer-fallback" role="alert">
          <p className="fallback-title">三维渲染不可用</p>
          <p className="fallback-body">当前浏览器不支持 WebGL 或图形上下文已丢失，无法进行真实三维渲染。几何数据与三视图不受影响，可改用二维学习。</p>
          {onUse2D && (
            <button className="primary-btn" type="button" onClick={onUse2D}>
              查看二维三视图与逐笔动画
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export const ModelViewer = memo(ModelViewerImpl);
export default ModelViewer;
