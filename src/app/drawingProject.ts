/** One portable calibration workspace. The only image is a new PNG of the
 * current raster. No original path, API context, results or edit history. */
import type { Point2, ViewId } from '../core/types';
import type { PairChoice, Region, UploadLine, UploadRegions } from '../engines/UploadViews';
import type { UploadCalibration } from './components/UploadCalibration';

export interface DrawingProject {
  width: number;
  height: number;
  regions: UploadRegions;
  lines: UploadLine[];
  calibration: UploadCalibration;
  dims: Record<'L' | 'W' | 'H', string>;
  pairChoice: PairChoice;
  allowCurved: boolean;
}

export const MAX_PROJECT_BYTES = 10 * 1024 * 1024;
export const MAX_DRAWING_SIDE = 1200;
const MAX_META = 1024 * 1024;
const MAGIC = 'GMPROJ\r\n';
const HEADER = 12; // 8 magic bytes + a little-endian uint32 metadata length

function check(condition: unknown, message = '项目数据无效。'): asserts condition {
  if (!condition) throw new Error(message);
}
function record(value: unknown): Record<string, unknown> {
  check(typeof value === 'object' && value !== null && !Array.isArray(value));
  return value as Record<string, unknown>;
}
function flag(value: unknown) {
  check(typeof value === 'boolean');
  return value;
}
function pick<T extends string>(value: unknown, options: readonly T[]): T {
  check(typeof value === 'string' && options.includes(value as T));
  return value as T;
}
function number(value: unknown, max: number, min = 0) {
  check(typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max,
    '项目坐标或数值越界。');
  return value;
}
function integer(value: unknown, max: number, min = 0) {
  check(Number.isSafeInteger(value));
  return number(value, max, min);
}
function numericField(value: unknown): string {
  check(typeof value === 'string' && value.length <= 64 &&
    (!value.trim() || (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim()) && Number.isFinite(Number(value)))),
  '请检查尺寸与标定数值。');
  return value;
}

/** Parse by explicit allowlist, on both export and import. No loaded object is
 * spread into a component, an API request or the next saved project. */
function normalize(value: unknown): DrawingProject {
  const p = record(value);
  const width = integer(p.width, MAX_DRAWING_SIDE, 1), height = integer(p.height, MAX_DRAWING_SIDE, 1);
  const point = (v: unknown): Point2 => {
    const a = record(v);
    return { x: number(a.x, width), y: number(a.y, height) };
  };
  const boxes = record(p.regions);
  const region = (view: ViewId): Region | null => {
    if (boxes[view] === null) return null;
    const r = record(boxes[view]);
    const { x, y } = point(r);
    const w = number(r.w, width), h = number(r.h, height);
    check(w > 0 && h > 0 && x + w <= width + 1e-6 && y + h <= height + 1e-6, '项目视图选框越界。');
    return { x, y, w, h };
  };
  const fields = (v: unknown) => {
    const a = record(v);
    const x = numericField(a.x), y = numericField(a.y);
    if (x.trim()) number(Number(x), width);
    if (y.trim()) number(Number(y), height);
    return { x, y };
  };
  const ids = new Set<number>();
  check(Array.isArray(p.lines) && p.lines.length <= 2000, '项目最多保存 2000 条线。');
  const lines = p.lines.map((v): UploadLine => {
    const l = record(v);
    const id = integer(l.id, 1_000_000_000, 1);
    check(!ids.has(id), '项目图线编号重复。');
    ids.add(id);
    return {
      id, a: point(l.a), b: point(l.b), view: pick(l.view, ['front','top','left']),
      kind: pick(l.kind, ['solid','dashed','center']), confirmed: flag(l.confirmed),
      uncertain: flag(l.uncertain), confidence: number(l.confidence, 1), votes: integer(l.votes, 10_000_000),
    };
  });
  const dims = record(p.dims), c = record(p.calibration);
  return {
    width, height, lines,
    regions: { front: region('front'), top: region('top'), left: region('left') },
    dims: { L: numericField(dims.L), W: numericField(dims.W), H: numericField(dims.H) },
    calibration: {
      method: pick(c.method, ['estimate','manual','points']), manual: numericField(c.manual),
      estimateConfirmed: flag(c.estimateConfirmed), a: fields(c.a), b: fields(c.b), length: numericField(c.length),
    },
    pairChoice: pick(p.pairChoice, ['auto','front-top','front-left','top-left']),
    allowCurved: flag(p.allowCurved),
  };
}

async function verifyImage(project: DrawingProject, png: Blob) {
  const header = new DataView(await png.slice(0, 24).arrayBuffer());
  check(header.byteLength === 24 && header.getUint32(0) === 0x89504e47 &&
    header.getUint32(4) === 0x0d0a1a0a && header.getUint32(8) === 13 && header.getUint32(12) === 0x49484452,
    '项目图片必须为 PNG。');
  check(header.getUint32(16) === project.width && header.getUint32(20) === project.height, '项目图片尺寸不符。');
  const end = new DataView(await png.slice(-12).arrayBuffer());
  check(end.getUint32(0) === 0 && end.getUint32(4) === 0x49454e44, '项目图片不完整。');
}

export async function encodeProject(snapshot: DrawingProject, png: Blob): Promise<Blob> {
  const project = normalize(snapshot);
  await verifyImage(project, png);
  const encoder = new TextEncoder();
  const metadata = encoder.encode(JSON.stringify({ version: 1, bytes: png.size, project }));
  check(metadata.length <= MAX_META && HEADER + metadata.length + png.size <= MAX_PROJECT_BYTES, '项目过大。');
  const header = new Uint8Array(HEADER);
  header.set(encoder.encode(MAGIC));
  new DataView(header.buffer).setUint32(8, metadata.length, true);
  return new Blob([header, metadata, png], { type: 'application/octet-stream' });
}

export async function decodeProject(file: Blob) {
  check(file.size <= MAX_PROJECT_BYTES, '项目超过 10 MB。');
  const header = new DataView(await file.slice(0, HEADER).arrayBuffer());
  check(header.byteLength === HEADER && await file.slice(0, 8).text() === MAGIC, '不是智绘校正项目。');
  const n = header.getUint32(8, true);
  check(n > 0 && n <= MAX_META && HEADER + n < file.size, '项目文件不完整。');
  let parsed: unknown;
  try { parsed = JSON.parse(await file.slice(HEADER, HEADER + n).text()); }
  catch { throw new Error('项目数据损坏。'); }
  const meta = record(parsed);
  check(meta.version === 1, '不支持此项目版本。');
  const image = file.slice(HEADER + n, file.size, 'image/png');
  check(image.size === meta.bytes, '项目图片不完整。');
  const project = normalize(meta.project);
  await verifyImage(project, image);
  return { project, image };
}

