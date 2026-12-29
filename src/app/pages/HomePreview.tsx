import { useEffect, useMemo, useRef, useState } from 'react';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { extractView } from '../../core/exercise';
import { buildBundle } from '../../engines/GeometryEngine';
import { BANK } from '../../engines/ProblemBank';
import { MiniView } from '../components/MiniView';
import { ModelViewer } from '../components/ModelViewer';

const cases = { hero: 6, recognize: 5, solver: 2, model: 1, draft: 4, tutor: 3, practice: 5 };
const planes = [['front', '主视图'], ['top', '俯视图'], ['left', '左视图']] as const;
type Kind = keyof typeof cases;

export default function HomePreview({ kind }: { kind: Kind }) {
  const [plane, setPlane] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const [nearby, setNearby] = useState(() => kind !== 'model' || !('IntersectionObserver' in window));
  useEffect(() => {
    if (nearby || !stage.current) return;
    const observer = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) setNearby(true);
    }, { rootMargin: '180px' });
    observer.observe(stage.current);
    return () => observer.disconnect();
  }, [nearby]);
  const problem = BANK[cases[kind]];
  const bundle = useMemo(() => buildBundle(ALL_MODEL_LIBRARY.find((spec) => spec.id === problem.specId)!, problem.params), [problem]);
  const views = useMemo(() => planes.map(([id]) => extractView(bundle.drawing, id)), [bundle]);
  const model = <ModelViewer mesh={bundle.mesh} preserveView displayMode="solid" cameraMode="perspective" gridVisible={false} axesVisible={false} autorotate={false} highlightPoints={null} />;
  if (kind === 'hero') {
    return (
      <div className="hero-stage">
        <div className="stage-heading"><span>{problem.name}</span><span>拖动模型旋转 · 滚轮缩放</span></div>
        {model}
        <div className="stage-projection">
          <MiniView graphic={views[plane]} title={planes[plane][1]} />
          <div className="stage-tabs" role="group" aria-label="示例投影视图">
            {planes.map(([id, label], index) => (
              <button key={id} type="button" aria-pressed={plane === index} onClick={() => setPlane(index)}>{label}</button>
            ))}
          </div>
        </div>
      </div>
    );
  }
  const indices = kind === 'solver' ? [0, 1, 2] : kind === 'recognize' ? [1] : kind === 'draft' ? [0, 2] : kind === 'tutor' ? [1, 2] : [2];
  return (
    <div ref={stage} className={`story-visual visual-${kind}`}>
      {kind === 'model' ? nearby && model : indices.map((i) => (
        <figure key={i}><MiniView graphic={views[i]} title={planes[i][1]} /><figcaption>{planes[i][1]}</figcaption></figure>
      ))}
    </div>
  );
}
