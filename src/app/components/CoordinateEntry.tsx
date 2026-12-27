import { useState, type FormEvent } from 'react';
import type { RawSeg } from '../../core/normalize2d';

const fields = ['起点 X', '起点 Y', '终点 X', '终点 Y'];

export function CoordinateEntry({ width, height, type, add }: {
  width: number; height: number; type: RawSeg['type']; add: (segment: RawSeg) => void;
}) {
  const [message, setMessage] = useState('');
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    const [x1, y1, x2, y2] = fields.map(name => Number(data.get(name)));
    if (Math.hypot(x2 - x1, y2 - y1) <= 1) {
      setMessage('两端点距离需大于 1 mm。');
      return;
    }
    add({ a: { x: x1, y: y1 }, b: { x: x2, y: y2 }, type });
    setMessage(`已添加 (${x1}, ${y1}) → (${x2}, ${y2}) mm。`);
    form.reset();
    form.querySelector('input')?.focus();
  };
  return (
    <details className="practice-entry">
      <summary>按坐标画线</summary>
      <p className="panel-hint">以左上角为原点，向右为 X，向下为 Y。使用所选线型和输入值，不吸附。</p>
      <form onSubmit={submit}>
        {fields.map((name, i) => (
          <label key={name}>{name} (mm)
            <input name={name} type="number" required step="any" min={0} max={i % 2 ? height : width}
              inputMode="decimal" placeholder={`0–${+(i % 2 ? height : width).toFixed(2)}`} />
          </label>
        ))}
        <button className="chip-btn" type="submit">添加线段</button>
      </form>
      <span role="status">{message}</span>
    </details>
  );
}
