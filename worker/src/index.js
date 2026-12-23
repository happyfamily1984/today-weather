// 오늘날씨 비교 기상 서버 (Cloudflare Worker)
//  - GET /v1/met?lat=&lon=  노르웨이 기상청 MET Norway Locationforecast 2.0 프록시 (Expires·If-Modified-Since 준수)
//  - GET /v1/gfs?lat=&lon=  미국 NOAA GFS 0.25° 한국 영역 배치 자료에서 지점 시계열
//  - GET /v1/health         배치 상태
//  - scheduled              6시간 간격 GFS 런을 NOMADS grib filter 에서 한국 영역·필요 변수만 잘라 받아 KV 에 저장
// 요청 경로에서는 GRIB 를 받지도 해독하지도 않는다. 배치가 없거나 오래되면 /v1/gfs 는 503 을 돌려주고 앱은 미국 행을 숨긴다.
import { parseGrib2 } from './grib2.js';

// MET 이용 조건: User-Agent 에 앱 이름과 연락처. 연락처는 워커 환경변수 MET_CONTACT(대시보드에서 설정)에서 읽는다.
const APP_UA = 'TodayWeatherKR/2.2 (+https://github.com/happyfamily1984/today-weather)';
const ua = env => env && env.MET_CONTACT ? `${APP_UA} ${env.MET_CONTACT}` : APP_UA;
const BOX = { top: 39, bottom: 33, left: 124, right: 132 };          // 한국 영역(독도·제주 포함)
const STEPS = Array.from({ length: 57 }, (_, i) => i * 3);            // 0~168시간, 3시간 간격
const PER_RUN_INVOCATION = 8;                                        // 무료 요금제 한도 안에서 한 번에 처리할 스텝 수
const STALE_H = 30;                                                  // 이보다 오래된 런은 내보내지 않음

const json = (obj, status = 200, extra = {}) => new Response(JSON.stringify(obj), {
  status, headers: Object.assign({ 'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*' }, extra)
});

export default {
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/v1/met') return await met(url, env);
      if (url.pathname === '/v1/gfs') return await gfsPoint(url, env);
      if (url.pathname === '/v1/batch' && req.method === 'POST') {
        // 수동 실행(점검용). 1분에 한 번만
        const last = await env.WX.get('gfs:manual');
        if (last && Date.now() - +last < 60e3) return json({ error: '1분 뒤에 다시' }, 429);
        await env.WX.put('gfs:manual', String(Date.now()), { expirationTtl: 300 });
        try { return json(await runBatch(env)); } catch (e) { return json({ error: String(e && e.stack || e) }, 500); }
      }
      if (url.pathname === '/v1/health') {
        const [meta, job] = await Promise.all([env.WX.get('gfs:meta', 'json'), env.WX.get('gfs:job', 'json')]);
        return json({ ok: true, gfs: meta ? { run: meta.run, steps: meta.steps.length, builtAt: meta.builtAt } : null, job, metContact: !!env.MET_CONTACT });
      }
      return json({ error: 'not found' }, 404);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500);
    }
  },
  async scheduled(event, env, ctx) {
    ctx.waitUntil(runBatch(env).catch(async e => {
      const job = (await env.WX.get('gfs:job', 'json')) || {};
      job.error = String(e && e.message || e); job.errorAt = Date.now();
      await env.WX.put('gfs:job', JSON.stringify(job));
    }));
  }
};

// ---------------- 노르웨이 MET 프록시 ----------------
// 이용 조건: 앱 식별 User-Agent, 좌표 소수점 4자리 이하, Expires 전 재요청 금지, 만료 뒤에는 If-Modified-Since 로 확인
const metCache = new Map(); // 인스턴스 메모리 캐시: key -> {body, expires, lastmod}
async function met(url, env) {
  const lat = round4(url.searchParams.get('lat')), lon = round4(url.searchParams.get('lon'));
  if (lat == null || lon == null) return json({ error: 'lat, lon 필요' }, 400);
  const key = lat + ',' + lon;
  const now = Date.now();
  const c = metCache.get(key);
  if (c && c.expires > now) return metResp(c, 'HIT');
  const headers = { 'User-Agent': ua(env), 'Accept': 'application/json' };
  if (c && c.lastmod) headers['If-Modified-Since'] = c.lastmod;
  const r = await fetch(`https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=${lat}&lon=${lon}`, { headers });
  if (r.status === 304 && c) {
    c.expires = parseExpires(r.headers.get('expires'), now); metCache.set(key, c);
    return metResp(c, 'REVALIDATED');
  }
  if (!r.ok) {
    if (c) return metResp(c, 'STALE');
    return json({ error: 'MET Norway ' + r.status }, 502);
  }
  const entry = { body: await r.text(), expires: parseExpires(r.headers.get('expires'), now), lastmod: r.headers.get('last-modified') };
  metCache.set(key, entry);
  if (metCache.size > 2000) metCache.delete(metCache.keys().next().value);
  return metResp(entry, 'MISS');
}
function metResp(c, state) {
  const sec = Math.max(0, Math.round((c.expires - Date.now()) / 1000));
  return new Response(c.body, { headers: {
    'content-type': 'application/json; charset=utf-8', 'access-control-allow-origin': '*',
    'cache-control': `public, max-age=${sec}`, 'expires': new Date(c.expires).toUTCString(),
    'x-met-expires': String(c.expires), 'x-cache': state,
    'x-attribution': 'Data from MET Norway (api.met.no), CC BY 4.0'
  } });
}
function parseExpires(h, now) { const t = h ? Date.parse(h) : NaN; return isNaN(t) ? now + 30 * 60e3 : Math.max(t, now + 60e3); }
function round4(v) { const n = parseFloat(v); return isNaN(n) ? null : Math.round(n * 1e4) / 1e4; }

// ---------------- NOAA GFS 배치 ----------------
const pad = n => String(n).padStart(2, '0');
const runId = d => `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}${pad(d.getUTCHours())}`;
export function candidateRun(now = Date.now()) {
  // 런 시각 + 약 4시간 30분 뒤면 168시간까지 다 올라온다
  const t = new Date(now - 4.5 * 3600e3);
  t.setUTCMinutes(0, 0, 0); t.setUTCHours(Math.floor(t.getUTCHours() / 6) * 6);
  return runId(t);
}
function filterUrl(run, step) {
  const d = run.slice(0, 8), h = run.slice(8);
  const f = String(step).padStart(3, '0');
  return `https://nomads.ncep.noaa.gov/cgi-bin/filter_gfs_0p25.pl?dir=%2Fgfs.${d}%2F${h}%2Fatmos&file=gfs.t${h}z.pgrb2.0p25.f${f}` +
    '&var_TMP=on&lev_2_m_above_ground=on&var_APCP=on&lev_surface=on&var_TCDC=on&lev_entire_atmosphere=on&var_CSNOW=on' +
    `&subregion=&toplat=${BOX.top}&leftlon=${BOX.left}&rightlon=${BOX.right}&bottomlat=${BOX.bottom}`;
}

// 한 스텝 파일에서 필요한 값만 뽑기
export function extractStep(buf, step) {
  const ms = parseGrib2(buf);
  const t2 = ms.find(m => m.discipline === 0 && m.cat === 0 && m.num === 0 && m.lev === 103 && m.levVal === 2 && !m.range);
  const cc = ms.find(m => m.discipline === 0 && m.cat === 6 && m.num === 1 && !m.range);
  const sn = ms.find(m => m.discipline === 0 && m.cat === 1 && m.num === 195 && !m.range);
  // 누적 강수: 구간이 가장 짧은(시작이 가장 늦은) 메시지
  const acc = ms.filter(m => m.discipline === 0 && m.cat === 1 && m.num === 8 && m.range && m.stat === 1).sort((a, b) => b.range[0] - a.range[0])[0];
  if (!t2) throw new Error('2m 기온 없음 f' + step);
  const g = t2;
  return {
    grid: { lat1: g.lat1, lon1: g.lon1, di: g.di, dj: g.dj, ni: g.ni, nj: g.nj, scan: g.scan },
    t: Array.from(g.values, v => Math.round((v - 273.15) * 10)),     // 0.1°C
    c: cc ? Array.from(cc.values, v => Math.round(v)) : null,          // %
    s: sn ? Array.from(sn.values, v => v > 0.5 ? 1 : 0) : null,        // 눈 여부
    acc: acc ? { start: acc.range[0], end: acc.range[1], v: Array.from(acc.values, v => Math.round(v * 100)) } : null // 0.01mm
  };
}
// 누적값 → 직전 3시간 강수량(0.1mm). 계산할 수 없으면 null (지어내지 않음)
export function precip3h(cur, prev) {
  if (!cur.acc) return null;
  const { start, end, v } = cur.acc;
  if (end - start === 3) return v.map(x => Math.round(x / 10));
  if (prev && prev.acc && prev.acc.start === start && prev.acc.end === end - 3) return v.map((x, i) => Math.max(0, Math.round((x - prev.acc.v[i]) / 10)));
  if (prev && prev.acc && prev.acc.end === end - 3 && prev.acc.start === start + 0) return v.map((x, i) => Math.max(0, Math.round((x - prev.acc.v[i]) / 10)));
  return null;
}

export async function runBatch(env, now = Date.now(), fetcher = fetch) {
  const meta = await env.WX.get('gfs:meta', 'json');
  let job = await env.WX.get('gfs:job', 'json');
  const cand = candidateRun(now);
  const fresh = () => ({ run: cand, next: 0, chunk: 0, chunks: [], prevAcc: null, grid: null, startedAt: now });
  if (!job || job.done || job.run < cand && job.next === 0) {
    if (meta && meta.run >= cand) return { idle: true, run: meta.run };
    job = fresh();
  }
  if (now - job.startedAt > 5 * 3600e3) job = fresh(); // 너무 오래 끌면 새 런으로
  const steps = STEPS.slice(job.next, job.next + PER_RUN_INVOCATION);
  const rows = [];
  let prev = job.prevAcc ? { acc: job.prevAcc } : null;
  for (const step of steps) {
    const r = await fetcher(filterUrl(job.run, step), { headers: { 'User-Agent': ua(env) } });
    if (r.status === 404 && rows.length === 0) { // 아직 안 올라옴 → 다음 차례에 다시
      await env.WX.put('gfs:job', JSON.stringify(Object.assign(job, { waiting: `f${step} 아직 없음`, checkedAt: now })));
      return { waiting: step, run: job.run };
    }
    if (!r.ok) break; // 중간 실패: 받은 만큼만 저장하고 다음 차례에 이어서
    const ex = extractStep(await r.arrayBuffer(), step);
    if (!job.grid) job.grid = ex.grid;
    rows.push({ h: step, t: ex.t, c: ex.c, s: ex.s, p: step === 0 ? ex.t.map(() => 0) : precip3h(ex, prev) });
    prev = ex.acc ? { acc: ex.acc } : prev;
  }
  if (!rows.length) return { error: 'no rows', run: job.run };
  const key = `gfs:${job.run}:c${job.chunk}`;
  await env.WX.put(key, JSON.stringify(rows), { expirationTtl: 3 * 86400 });
  job.chunks.push(key); job.chunk++; job.next += rows.length;
  job.prevAcc = prev ? prev.acc : null;
  delete job.waiting; delete job.error;
  if (job.next >= STEPS.length) {
    const newMeta = { run: job.run, steps: STEPS, chunks: job.chunks, grid: job.grid, builtAt: Date.now(), source: 'NOAA NCEP GFS 0.25° (NOMADS)' };
    await env.WX.put('gfs:meta', JSON.stringify(newMeta));
    job = { run: job.run, done: true, finishedAt: Date.now() };
  }
  await env.WX.put('gfs:job', JSON.stringify(job));
  return { run: job.run, next: job.next, done: !!job.done };
}

// ---------------- GFS 지점 조회 ----------------
let memo = { run: null, rows: null, meta: null, at: 0 };
async function loadRows(env) {
  if (memo.rows && Date.now() - memo.at < 10 * 60e3) return memo;
  const meta = await env.WX.get('gfs:meta', 'json');
  if (!meta) return null;
  if (memo.run !== meta.run || !memo.rows) {
    const parts = await Promise.all(meta.chunks.map(k => env.WX.get(k, 'json')));
    if (parts.some(p => !p)) return null;
    memo = { run: meta.run, rows: parts.flat(), meta, at: Date.now() };
  } else memo.at = Date.now();
  return memo;
}
async function gfsPoint(url, env) {
  const lat = parseFloat(url.searchParams.get('lat')), lon = parseFloat(url.searchParams.get('lon'));
  if (isNaN(lat) || isNaN(lon)) return json({ error: 'lat, lon 필요' }, 400);
  if (lat < BOX.bottom || lat > BOX.top || lon < BOX.left || lon > BOX.right) return json({ error: '한국 영역 밖' }, 404);
  const m = await loadRows(env);
  if (!m) return json({ error: 'GFS 자료 준비 중' }, 503);
  const runT = Date.UTC(+m.run.slice(0, 4), +m.run.slice(4, 6) - 1, +m.run.slice(6, 8), +m.run.slice(8, 10));
  if (Date.now() - runT > STALE_H * 3600e3) return json({ error: 'GFS 자료가 오래됨', run: m.run }, 503);
  const g = m.meta.grid;
  // 남→북(scan 64) 격자에서 쌍선형 보간
  const fy = (lat - g.lat1) / g.dj, fx = (lon - g.lon1) / g.di;
  const j0 = Math.max(0, Math.min(g.nj - 2, Math.floor(fy))), i0 = Math.max(0, Math.min(g.ni - 2, Math.floor(fx)));
  const wy = Math.min(1, Math.max(0, fy - j0)), wx = Math.min(1, Math.max(0, fx - i0));
  const idx = (j, i) => j * g.ni + i;
  const ids = [idx(j0, i0), idx(j0, i0 + 1), idx(j0 + 1, i0), idx(j0 + 1, i0 + 1)];
  const ws = [(1 - wy) * (1 - wx), (1 - wy) * wx, wy * (1 - wx), wy * wx];
  const bil = arr => arr ? ids.reduce((s, k, n) => s + arr[k] * ws[n], 0) : null;
  const near = ids[ws.indexOf(Math.max(...ws))];
  const out = { model: 'NOAA GFS 0.25°', run: m.run, runTime: new Date(runT).toISOString(), attribution: 'NOAA NCEP GFS (public domain)', step: 3, hours: [] };
  for (const r of m.rows) {
    out.hours.push({
      time: new Date(runT + r.h * 3600e3).toISOString(),
      t: Math.round(bil(r.t)) / 10,
      p: r.p ? Math.round(bil(r.p)) / 10 : null,     // 직전 3시간 강수량(mm)
      c: r.c ? Math.round(bil(r.c)) : null,          // 전운량(%)
      s: r.s ? r.s[near] : 0                          // 눈(범주형)
    });
  }
  return json(out, 200, { 'cache-control': 'public, max-age=900' });
}
