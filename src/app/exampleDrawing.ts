import { extractView } from '../core/exercise';
import { defaultParams, findSpec } from '../core/library';
import { buildBundle } from '../engines/GeometryEngine';

/** Generate only a PNG and its known scale. All recognition and verification
 * use the same upload pipeline as a user's own file. */
export async function exampleDrawing() {
  const spec = findSpec('cell-cuboid')!;
  const drawing = buildBundle(spec, defaultParams(spec)).drawing;
  const surface = document.createElement('canvas');
  surface.width = 800;
  surface.height = 600;
  const ctx = surface.getContext('2d');
  if (!ctx) throw new Error('无法生成示例。');
  const pixelsPerMm = 4;
  ctx.lineWidth = 4;
  ctx.strokeStyle = '#162435';
  for (const view of ['front', 'top', 'left'] as const) {
    const { strokes } = extractView(drawing, view);
    const x = view === 'left' ? 496 : 88, y = view === 'top' ? 372 : 96;
    for (const stroke of strokes) {
      ctx.setLineDash(stroke.type === 'hidden' ? [10, 6] : stroke.type === 'center' ? [18, 5, 3, 5] : []);
      ctx.beginPath();
      stroke.points.forEach((p, i) => {
        const u = x + p.x * pixelsPerMm, v = y + p.y * pixelsPerMm;
        if (i) ctx.lineTo(u, v);
        else ctx.moveTo(u, v);
      });
      if (stroke.closed) ctx.closePath();
      ctx.stroke();
    }
  }
  const blob = await new Promise<Blob | null>(resolve => surface.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('示例生成失败。');
  return { file: new File([blob], '长方体示例.png', { type: 'image/png' }), scale: 1 / pixelsPerMm };
}
