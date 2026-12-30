import type { BinaryImage, DetectedSegment } from './imagecv';

// Pixel runs occupy [start, end). A two-pixel stroke in columns 39 and 40
// has its centre at x=40 in the image coordinates used for calibration.
interface Strip {
  start: number;
  end: number;
  low: number;
  high: number;
}

function strips({ w, h, data }: BinaryImage, vertical: boolean): Strip[] | null {
  const rows = vertical ? w : h, columns = vertical ? h : w;
  const found: Strip[] = [];
  let previous = new Map<number, Strip>();
  for (let row = 0; row < rows; row++) {
    const current = new Map<number, Strip>();
    const ink = (i: number) => data[vertical ? i * w + row : row * w + i];
    for (let i = 0; i < columns;) {
      if (!ink(i)) { i++; continue; }
      const start = i;
      while (i < columns && ink(i)) i++;
      if (i - start < 9) continue;
      let strip = previous.get(start);
      if (strip && strip.end === i) {
        strip.high = row + 1;
        if (strip.high - strip.low > 5) return null;
      } else {
        if (found.length >= 40) return null;
        strip = { start, end: i, low: row, high: row + 1 };
        found.push(strip);
      }
      current.set(start, strip);
    }
    previous = current;
  }
  return found;
}

const middle = (s: Strip) => (s.low + s.high) / 2;

/** Strict alternative for clean axis-aligned digital drawings. Every endpoint must
 * meet a perpendicular stroke and every ink pixel must be explained. Never infer a
 * missing edge, bridge white space, or discard noise to obtain a closed outline. */
export function readOrthogonalInk(bin: BinaryImage): DetectedSegment[] | null {
  const horizontal = strips(bin, false);
  if (!horizontal?.length) return null;
  const vertical = strips(bin, true);
  if (!vertical?.length || horizontal.length + vertical.length > 40) return null;
  const covered = new Uint8Array(bin.data.length);
  const segments: DetectedSegment[] = [];
  for (const upright of [false, true]) {
    const [lines, across] = upright ? [vertical, horizontal] : [horizontal, vertical];
    for (const line of lines) {
      const crossing = across.filter(s => s.start <= line.low && s.end >= line.high);
      const first = crossing.find(s => s.low === line.start);
      const last = crossing.find(s => s.high === line.end);
      if (!first || !last || middle(last) - middle(first) < 6) return null;
      for (let i = line.low; i < line.high; i++) for (let j = line.start; j < line.end; j++) {
        covered[upright ? j * bin.w + i : i * bin.w + j] = 1;
      }
      const point = (s: Strip) => upright
        ? { x: middle(line), y: middle(s) }
        : { x: middle(s), y: middle(line) };
      segments.push({ a: point(first), b: point(last), kind: 'solid',
        confidence: 1, uncertain: false, votes: line.end - line.start });
    }
  }
  if (bin.data.some((value, i) => value !== covered[i])) return null;
  return segments;
}
