/**
 * 全局状态管理（React Context + useReducer）。
 * 职责：模型/题目选择、参数化探索、显示开关、动画速度、几何重建（防抖）与
 * 错误状态。几何产物（bundle）由 GeometryEngine 在 effect 中重建，全应用共享
 * 同一份数据 —— 与"统一几何数据源"规范一致。
 */
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ALL_MODEL_LIBRARY, defaultParams, findSpec } from '../core/library';
import type { SolidSpec } from '../core/types';
import * as GeometryEngine from '../engines/GeometryEngine';
import { generateLesson, type TutorStep } from '../engines/AITutor';
import { storage } from '../engines/StorageService';
import type { GeometryBundle } from '../engines/spec';

// ---------- Toast ----------
interface ToastMsg {
  id: number;
  text: string;
}

interface ToastCtx {
  push: (text: string) => void;
}

const ToastContext = createContext<ToastCtx>({ push: () => {} });

let toastSeq = 0;

export function ToastProvider({ children }: { children: ReactNode }) {
  const [msgs, setMsgs] = useState<ToastMsg[]>([]);
  const push = useCallback((text: string) => {
    const id = ++toastSeq;
    setMsgs(m => [...m.filter(item => item.text !== text).slice(-2), { id, text }]);
    window.setTimeout(() => setMsgs((m) => m.filter((x) => x.id !== id)), 3200);
  }, []);
  const value = useMemo(() => ({ push }), [push]);
  return (
    <ToastContext.Provider value={value}>
      {children}
      <div className="toast-stack" aria-live="polite">
        {msgs.map((m) => (
          <div key={m.id} className="toast" role="status">
            {m.text}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastCtx {
  return useContext(ToastContext);
}

// ---------- Store ----------
export interface DrawOpts {
  showHidden: boolean;
  showCenter: boolean;
  showGuides: boolean;
  showLabels: boolean;
  showDims: boolean;
}

interface State {
  specId: string;
  params: Record<string, number>;
  problemId: string | null;
  drawOpts: DrawOpts;
  link3d: boolean;
  wireframe: boolean;
  autorotate: boolean;
  speed: number;
}

type Action =
  | { type: 'select-model'; specId: string; params?: Record<string, number>; problemId?: null }
  | { type: 'load-problem'; problemId: string; specId: string; params: Record<string, number> }
  | { type: 'set-param'; key: string; value: number }
  | { type: 'set-drawopt'; key: keyof DrawOpts; value: boolean }
  | { type: 'set-flag'; key: 'link3d' | 'wireframe' | 'autorotate'; value: boolean }
  | { type: 'set-speed'; value: number }
  | { type: 'reset-params' };

function initialState(): State {
  const settings = storage.getSettings();
  const last = storage.getLastModel();
  const spec = (last && findSpec(last)) || ALL_MODEL_LIBRARY[0];
  return {
    specId: spec.id,
    params: defaultParams(spec),
    problemId: null,
    drawOpts: {
      showHidden: settings.showHidden,
      showCenter: settings.showCenter,
      showGuides: settings.showGuides,
      showLabels: settings.showLabels,
      showDims: settings.showDims,
    },
    link3d: settings.link3d,
    wireframe: false,
    autorotate: false,
    speed: settings.speed > 0 ? settings.speed : 1,
  };
}

function reducer(state: State, action: Action): State {
  switch (action.type) {
    case 'select-model': {
      const spec = findSpec(action.specId);
      if (!spec) return state;
      return {
        ...state,
        specId: spec.id,
        params: action.params ?? defaultParams(spec),
        problemId: action.problemId ?? null,
      };
    }
    case 'load-problem':
      return { ...state, problemId: action.problemId, specId: action.specId, params: { ...action.params } };
    case 'set-param':
      return { ...state, params: { ...state.params, [action.key]: action.value } };
    case 'set-drawopt':
      return { ...state, drawOpts: { ...state.drawOpts, [action.key]: action.value } };
    case 'set-flag':
      return { ...state, [action.key]: action.value } as State;
    case 'set-speed':
      return { ...state, speed: action.value };
    case 'reset-params': {
      const spec = findSpec(state.specId);
      return spec ? { ...state, params: defaultParams(spec) } : state;
    }
    default:
      return state;
  }
}

interface StoreCtx {
  state: State;
  spec: SolidSpec;
  bundle: GeometryBundle | null;
  building: boolean;
  buildError: string | null;
  lesson: TutorStep[];
  dispatch: React.Dispatch<Action>;
  /** 立即重建（错误重试按钮用） */
  retry: () => void;
}

const StoreContext = createContext<StoreCtx | null>(null);

const REBUILD_DEBOUNCE_MS = 140;

export function StoreProvider({ children }: { children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, undefined, initialState);
  const [built, setBuilt] = useState<GeometryBundle | null>(null);
  const [building, setBuilding] = useState(true);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const spec = useMemo(
    () => findSpec(state.specId) ?? ALL_MODEL_LIBRARY[0],
    [state.specId],
  );

  // 记忆最近模型
  useEffect(() => {
    storage.setLastModel(state.specId);
  }, [state.specId]);

  // 防抖重建统一几何源（模型/参数变化 → 3D、三视图、动画、讲解全链路同步）
  const paramsKey = JSON.stringify(state.params);
  const rebuildTimer = useRef(0);
  useEffect(() => {
    window.clearTimeout(rebuildTimer.current);
    setBuilding(true);
    rebuildTimer.current = window.setTimeout(() => {
      try {
        const next = GeometryEngine.buildBundle(spec, state.params);
        setBuilt(next);
        setBuildError(null);
      } catch (err) {
        setBuilt(null);
        setBuildError(err instanceof Error ? err.message : String(err));
      } finally {
        setBuilding(false);
      }
    }, REBUILD_DEBOUNCE_MS);
    return () => window.clearTimeout(rebuildTimer.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, paramsKey, retryToken]);

  // 选择和滑杆先于重建 effect 生效。只向操作和教学提供与当前输入一致的几何。
  const bundle = useMemo(() => {
    if (building || !built || built.specId !== spec.id) return null;
    const keys = Object.keys(state.params);
    if (keys.length !== Object.keys(built.params).length ||
        keys.some(k => built.params[k] !== state.params[k])) return null;
    return built;
  }, [building, built, spec.id, state.params]);

  // 等新几何接管画布后才释放旧模型，避免重建期间闪烁。
  // 子组件（ModelViewer.setModel）的 effect 先于本 effect 执行，不会消费已释放几何。
  const prevBundleRef = useRef<GeometryBundle | null>(null);
  useEffect(() => {
    const prev = prevBundleRef.current;
    prevBundleRef.current = built;
    if (prev && prev !== built) {
      prev.mesh.geometry.dispose();
      prev.mesh.bvhGeometry.dispose();
    }
  }, [built]);

  const retry = useCallback(() => setRetryToken((v) => v + 1), []);

  // 参数即时校验（不阻塞滑杆，错误在重建失败时展示）
  const lesson = useMemo(() => {
    if (!bundle) return [];
    try {
      return generateLesson(spec, state.params, bundle.drawing);
    } catch {
      return [];
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bundle, spec, paramsKey]);

  // 设置持久化
  useEffect(() => {
    storage.updateSettings({
      speed: state.speed,
      ...state.drawOpts,
      link3d: state.link3d,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.speed, state.drawOpts, state.link3d]);

  const value = useMemo<StoreCtx>(
    () => ({ state, spec, bundle, building, buildError, lesson, dispatch, retry }),
    [state, spec, bundle, building, buildError, lesson, retry],
  );

  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>;
}

export function useStore(): StoreCtx {
  const ctx = useContext(StoreContext);
  if (!ctx) throw new Error('useStore 必须在 StoreProvider 内使用');
  return ctx;
}
