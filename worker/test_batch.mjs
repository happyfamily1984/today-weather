import { runBatch, candidateRun } from './src/index.js';
import worker from './src/index.js';
const store = new Map();
const kv = { async get(k, t) { const v = store.get(k); if (v == null) return null; return t === 'json' ? JSON.parse(v) : v; }, async put(k, v) { store.set(k, typeof v === 'string' ? v : String(v)); }, async delete(k) { store.delete(k); } };
const env = { WX: kv };
// 2026-12-22 18z 런이 후보가 되는 시각
const now = Date.UTC(2026, 11, 22, 23, 0);
console.log('candidate', candidateRun(now));
let cpu = 0;
const timedFetch = async (u, o) => { const t0 = process.cpuUsage(); const r = await fetch(u, o); cpu -= 0; return r; };
for (let i = 0; i < 8; i++) {
  const c0 = process.cpuUsage();
  const r = await runBatch(env, now + i * 600e3, timedFetch);
  const c1 = process.cpuUsage(c0);
  console.log(i, JSON.stringify(r), 'cpu(ms, incl. fetch overhead)', ((c1.user + c1.system) / 1000).toFixed(1));
  if (r.done || r.idle) break;
}
console.log('keys', [...store.keys()]);
const meta = JSON.parse(store.get('gfs:meta'));
console.log('meta', meta.run, meta.grid, meta.chunks.length);
// 지점 조회: 서울 강남(37.50,127.04) — 오래됨 판정 피하려 Date.now 고정
const realNow = Date.now; Date.now = () => now + 3600e3;
const res = await worker.fetch(new Request('https://x/v1/gfs?lat=37.5006&lon=127.0364'), env, {});
const j = await res.json(); Date.now = realNow;
console.log(res.status, j.run, j.hours.length, JSON.stringify(j.hours.slice(0, 6)));
console.log('precip nulls', j.hours.filter(h => h.p == null).length, 'sum 7d mm', j.hours.reduce((s, h) => s + (h.p || 0), 0).toFixed(1));
