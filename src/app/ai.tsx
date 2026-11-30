import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';

export interface AiConfig {
  enabled: boolean;
  endpoint: string;
  textModel: string;
  visionModel: string;
  hasKey: boolean;
}

export type AiSettings = Omit<AiConfig, 'hasKey'> & { apiKey: string; removeKey: boolean };
export interface AiRequest {
  feature: 'test' | 'tutor' | 'vision' | 'solver' | 'practice';
  text: string;
  image?: string;
}

type Failure = { ok: false; error: string };
interface AiBridge {
  get(): Promise<AiConfig | null>;
  save(settings: AiSettings): Promise<{ ok: true; settings: AiConfig } | Failure>;
  complete(input: AiRequest & { id: string }): Promise<{ ok: true; text: string } | Failure>;
  cancel(id: string): void;
}

declare global {
  interface Window { graphmindAI?: AiBridge }
}

const AiContext = createContext<{
  available: boolean;
  config: AiConfig | null;
  save(input: AiSettings): Promise<void>;
} | null>(null);

export function AiProvider({ children }: { children: ReactNode }) {
  const [config, setConfig] = useState<AiConfig | null>(null);
  const bridge = window.graphmindAI;
  useEffect(() => {
    let alive = true;
    void bridge?.get().then((data) => { if (alive) setConfig(data); }).catch(() => {});
    return () => { alive = false; };
  }, [bridge]);
  const save = async (input: AiSettings) => {
    if (!bridge) throw new Error('请在 Windows 桌面版中设置 AI API。');
    const result = await bridge.save(input);
    if (!result.ok) throw new Error(result.error);
    setConfig(result.settings);
  };
  return <AiContext.Provider value={{ available: Boolean(bridge), config, save }}>{children}</AiContext.Provider>;
}

export function useAi() {
  const state = useContext(AiContext);
  if (!state) throw new Error('AI configuration context is missing');
  return {
    ...state,
    textReady: Boolean(state.config?.enabled && state.config.textModel),
    visionReady: Boolean(state.config?.enabled && state.config.visionModel),
  };
}

export async function requestAi(input: AiRequest, signal: AbortSignal): Promise<string> {
  const bridge = window.graphmindAI;
  if (!bridge) throw new Error('请在 Windows 桌面版中使用 AI API。');
  if (signal.aborted) throw new DOMException('请求已取消。', 'AbortError');
  const id = crypto.randomUUID();
  const cancel = () => bridge.cancel(id);
  signal.addEventListener('abort', cancel, { once: true });
  try {
    const result = await bridge.complete({ ...input, id });
    if (signal.aborted) throw new DOMException('请求已取消。', 'AbortError');
    if (!result.ok) throw new Error(result.error);
    return result.text;
  } finally {
    signal.removeEventListener('abort', cancel);
  }
}
