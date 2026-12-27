import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StorageService } from '../src/engines/StorageService';

const historyKey = 'gm-draw-history';
const progressKey = 'gm-draw-progress';
const old = {
  id: 'old', at: 1700000000000, problemId: 'GM-03', problemName: '旧练习', score: 86,
  counts: { missing: 1 }, segments: [{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, type: 'visible' as const }],
};
function setup() {
  const data = new Map<string, string>();
  const failures = new Set<string>();
  const open = () => new StorageService({
    getItem: key => data.get(key) ?? null,
    setItem(key, value) {
      if (failures.has(key)) throw new Error('Storage full');
      data.set(key, value);
    },
    removeItem(key) { data.delete(key); },
  });
  return { data, failures, open };
}
test('旧记录没有辅助信息时保持未知，损坏线段不影响其余记录，错因缺项安全读取', () => {
  const { open, data } = setup();
  data.set(historyKey, JSON.stringify([null, { ...old, id: 'bad', segments: [{ a: null }] },
    old, { ...old, id: 'missing-counts', counts: null }, { ...old, id: 'bad-type', segments: [{ ...old.segments[0], type: 'bad' }] }]));
  const result = open().getDrawHistory();
  assert.equal(result.length, 4);
  assert.equal(result[1].assistance, 'unknown');
  assert.deepEqual(result[1].segments, old.segments);
  assert.equal(result[1].counts.missing, 1);
  assert.equal(result[2].counts.extra ?? 0, 0);
  assert.deepEqual(result[0].segments, []);
  assert.deepEqual(result[3].segments, []);
});

test('存储被拒时不丢旧记录和最高分，同一次重试只记录一次，复练另计', () => {
  const { open, data, failures } = setup();
  data.set(historyKey, JSON.stringify([old]));
  data.set(progressKey, JSON.stringify({ 'GM-03': 99 }));
  const storage = open();
  const retry = { ...old, id: 'resubmit', score: 80, assistance: 'review' as const };
  failures.add(historyKey);
  assert.equal(storage.addDrawRecord(retry), 'history-failed');
  assert.equal(data.get(historyKey), JSON.stringify([old]));
  failures.clear();
  assert.equal(storage.addDrawRecord(retry), 'saved');
  assert.equal(storage.addDrawRecord(retry), 'saved');
  assert.equal(open().getDrawHistory().length, 2);
  assert.equal(open().getDrawProgress()['GM-03'], 99);
  const next = { ...retry, id: 'independent', score: 100, assistance: 'independent' as const };
  failures.add(progressKey);
  assert.equal(storage.addDrawRecord(next), 'progress-failed');
  assert.equal(open().getDrawProgress()['GM-03'], 100);
  failures.clear();
  assert.equal(storage.addDrawRecord(next), 'saved');
  assert.deepEqual(open().getDrawHistory().map(r => r.assistance), ['independent', 'review', 'unknown']);
  assert.equal(JSON.parse(data.get(progressKey)!)['GM-03'], 100);
  assert.deepEqual(JSON.parse(data.get(historyKey)!)[2], old);
});

test('整份历史损坏时拒绝覆写，首次启动存储不可写仍能进入练习', () => {
  const { open, data, failures } = setup();
  failures.add('gm-version');
  const storage = open();
  data.set(historyKey, '{bad-json');
  assert.deepEqual(storage.getDrawHistory(), []);
  assert.equal(storage.addDrawRecord(old), 'history-failed');
  assert.equal(data.get(historyKey), '{bad-json');
});

test('已有 50 条历史时保留最旧原文，零长坏线只阻止本条恢复', () => {
  const { open, data } = setup();
  const prior = Array.from({ length: 50 }, (_, i) => ({ ...old, id: `prior-${i}`, score: i === 49 ? 97 : 70 }));
  prior[0].segments = [{ ...old.segments[0], b: old.segments[0].a }];
  data.set(historyKey, JSON.stringify(prior));
  const storage = open();
  assert.equal(storage.addDrawRecord(old), 'saved');
  assert.deepEqual(JSON.parse(data.get(historyKey)!).slice(1), prior);
  assert.equal(storage.getDrawProgress()['GM-03'], 97);
  assert.deepEqual(storage.getDrawHistory()[1].segments, []);
  assert.deepEqual(storage.getDrawHistory()[2].segments, old.segments);
});

test('最高分写回使用同一份已读快照，不因第二次读取失败而覆盖其他题', () => {
  const data = new Map([[progressKey, JSON.stringify({ 'GM-01': 100 })]]);
  let reads = 0;
  const storage = new StorageService({
    getItem(key) {
      if (key === progressKey && ++reads > 1) throw new Error('interrupted read');
      return data.get(key) ?? null;
    },
    setItem(key, value) { data.set(key, value); },
    removeItem(key) { data.delete(key); },
  });
  assert.equal(storage.addDrawRecord(old), 'saved');
  assert.deepEqual(JSON.parse(data.get(progressKey)!), { 'GM-01': 100, 'GM-03': old.score });
});
