import type { Point2 } from '../../core/types';

type CoordinateFields = { x: string; y: string };
export interface UploadCalibration {
  method: 'estimate' | 'manual' | 'points';
  manual: string;
  estimateConfirmed: boolean;
  a: CoordinateFields;
  b: CoordinateFields;
  length: string;
}

export const emptyCalibration: UploadCalibration = {
  method: 'estimate', manual: '', estimateConfirmed: false,
  a: { x: '', y: '' }, b: { x: '', y: '' }, length: '',
};

export const calibrationNames = { estimate: '主视选框估算', manual: '手动比例', points: '两点标定' };

export function readPoint(fields: CoordinateFields, width: number, height: number): Point2 | null {
  if (!fields.x.trim() || !fields.y.trim()) return null;
  const x = Number(fields.x);
  const y = Number(fields.y);
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || y < 0 || x > width || y > height) return null;
  return { x, y };
}

export function readScale(c: UploadCalibration, width: number, height: number, frontWidth: number, L: string) {
  let mmPerPixel = 0;
  let error = '';
  if (c.method === 'points') {
    const a = readPoint(c.a, width, height);
    const b = readPoint(c.b, width, height);
    const distance = a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
    if (!distance) error = '请选择图内两个不同的端点，或填写它们的图像坐标。';
    else mmPerPixel = Number(c.length) / distance;
  } else if (c.method === 'manual') {
    mmPerPixel = Number(c.manual);
  } else if (frontWidth > 0) {
    mmPerPixel = Number(L) / frontWidth;
    if (!c.estimateConfirmed) error = '请对齐主视图外轮廓并确认选框，或使用两点标定。';
  }
  if (!Number.isFinite(mmPerPixel) || mmPerPixel <= 0) {
    mmPerPixel = 0;
    const missing = { points: '已知长度必须是大于零的有限毫米数。', manual: '手动比例必须是大于零的有限数。', estimate: '请录入总长 L 并划定主视图，或选择其他标定方式。' };
    error ||= missing[c.method];
  }
  return { mmPerPixel, error };
}

interface Props {
  calibration: UploadCalibration;
  width: number;
  height: number;
  scale: number;
  onChange: (c: UploadCalibration) => void;
  onPick: () => void;
}

export function UploadCalibrationPanel({ calibration: c, width, height, scale, onChange, onPick }: Props) {
  return (
    <div className="rec-calibration">
      <label className="setting-row">标定方式
        <select aria-label="标定方式" value={c.method} onChange={(e) => {
          const method = e.target.value as UploadCalibration['method'];
          onChange({ ...c, method });
          if (method === 'points') onPick();
        }}>
          <option value="estimate">主视选框估算</option>
          <option value="points">两点标定</option>
          <option value="manual">手动比例</option>
        </select>
      </label>
      <label className="setting-row"><span>手动比例 mm/px</span>
        <input aria-label="手动比例 mm/px" value={c.manual} inputMode="decimal" placeholder="输入毫米/像素"
          onChange={(e) => onChange({ ...c, method: 'manual', manual: e.target.value })} />
      </label>
      {c.method === 'estimate' && <label className="check-row rec-estimate-confirm">
        <input type="checkbox" checked={c.estimateConfirmed} onChange={(e) => onChange({ ...c, estimateConfirmed: e.target.checked })} />
        已确认主视图选框左右边缘对齐工件外轮廓，框内宽度对应总长 L。
      </label>}
      {c.method === 'points' && <>
        <p className="panel-hint">在图上依次点选 A、B，或输入端点坐标。当前图像为 {width} × {height} px。</p>
        <button type="button" className="chip-btn" onClick={onPick}>在图上选两点</button>
        {(['a', 'b'] as const).map((key) => <div className="rec-point-fields" key={key}>
          {(['x', 'y'] as const).map((axis) => <label key={axis}>
            {key.toUpperCase()} · {axis.toUpperCase()} (px)
            <input aria-label={`标定点 ${key.toUpperCase()} ${axis.toUpperCase()}`} value={c[key][axis]} inputMode="decimal"
              onChange={(e) => onChange({ ...c, [key]: { ...c[key], [axis]: e.target.value } })} />
          </label>)}
        </div>)}
        <label className="setting-row">已知长度 mm
          <input value={c.length} aria-label="已知长度 mm" inputMode="decimal" onChange={(e) => onChange({ ...c, length: e.target.value })} />
        </label>
      </>}
      <p className="panel-hint rec-scale-readout" role="status">{calibrationNames[c.method]} · 当前比例：{scale ? `${Number(scale.toPrecision(6))} mm/px` : '未确定'}</p>
      <p className="panel-hint">单一比例适用于正对图纸拍摄或扫描的图像。明显透视变形时，请重新正拍。</p>
    </div>
  );
}
