/**
 * ModelViewer — ModelViewer 模块的 React 封装。
 * 内部持有框架无关的 Viewer3D 实例（src/ui/viewer3d.ts），负责生命周期挂载/释放、
 * 视角控制、线框/自动旋转与 3D-2D 联动高亮。WebGL 不可用时真实降级为提示。
 */
import { useEffect, useRef, useState } from 'react';
import { Viewer3D } from '../../ui/viewer3d';
import type { SolidMesh, Vec3 } from '../../engines/spec';

interface Props {
  mesh: SolidMesh | null;
  /** 参数微调时保留视角；换模型/换题时复位 */
  preserveView: boolean;
  wireframe: boolean;
  autorotate: boolean;
  /** 3D-2D 联动高亮（来自同一几何源的笔画 3D 点列） */
  highlightPoints: Vec3[] | null;
  onReady?: (viewer: Viewer3D | null) => void;
}

export function ModelViewer({ mesh, preserveView, wireframe, autorotate, highlightPoints, onReady }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewerRef = useRef<Viewer3D | null>(null);
  const [webglFailed, setWebglFailed] = useState(false);
  const readyRef = useRef(onReady);
  readyRef.current = onReady;
  const preserveRef = useRef(preserveView);
  preserveRef.current = preserveView;

  // 挂载 / 释放
  useEffect(() => {
    if (!containerRef.current) return;
    try {
      const viewer = new Viewer3D(containerRef.current);
      viewerRef.current = viewer;
      readyRef.current?.(viewer);
    } catch {
      setWebglFailed(true);
      readyRef.current?.(null);
    }
    return () => {
      viewerRef.current?.dispose();
      viewerRef.current = null;
    };
  }, []);

  // 模型更新（preserveView 由父级依据变更来源传入：参数微调 true / 换模型 false）
  useEffect(() => {
    const viewer = viewerRef.current;
    if (!viewer || !mesh) return;
    viewer.setModel(mesh, preserveRef.current);
  }, [mesh]);

  useEffect(() => {
    viewerRef.current?.setWireframe(wireframe);
  }, [wireframe, mesh]);

  useEffect(() => {
    viewerRef.current?.setAutoRotate(autorotate);
  }, [autorotate]);

  useEffect(() => {
    viewerRef.current?.highlight(highlightPoints);
  }, [highlightPoints]);

  return (
    <div className="viewer3d" ref={containerRef} aria-label="三维模型视图">
      {webglFailed && (
        <div className="viewer-fallback">
          当前浏览器不支持 WebGL，三维视图不可用；三视图与逐笔动画仍可正常使用。
        </div>
      )}
    </div>
  );
}
