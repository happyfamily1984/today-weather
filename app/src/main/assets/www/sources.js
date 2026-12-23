// 기상 출처별 수집과 정규화
// 정규화 형식: { cur:{tp,fl,rh,ws,wc,pop,pr}, hours:[{k,tp,wc,pop,pr}], days:[{d,wc,mx,mn,pop,pr}], issued, at }
(function () {
  const { kst, dayKey, hourKey, addDays, pad, getJson, feels, dist } = U;

  // ---------- 기상청 ----------
  function toGrid(lat, lon) {
    const RE = 6371.00877, GRID = 5.0, SLAT1 = 30.0, SLAT2 = 60.0, OLON = 126.0, OLAT = 38.0, XO = 43, YO = 136;
    const D = Math.PI / 180, re = RE / GRID, s1 = SLAT1 * D, s2 = SLAT2 * D, olon = OLON * D, olat = OLAT * D;
    let sn = Math.tan(Math.PI * 0.25 + s2 * 0.5) / Math.tan(Math.PI * 0.25 + s1 * 0.5);
    sn = Math.log(Math.cos(s1) / Math.cos(s2)) / Math.log(sn);
    let sf = Math.tan(Math.PI * 0.25 + s1 * 0.5); sf = Math.pow(sf, sn) * Math.cos(s1) / sn;
    let ro = Math.tan(Math.PI * 0.25 + olat * 0.5); ro = re * sf / Math.pow(ro, sn);
    let ra = Math.tan(Math.PI * 0.25 + lat * D * 0.5); ra = re * sf / Math.pow(ra, sn);
    let th = lon * D - olon; if (th > Math.PI) th -= 2 * Math.PI; if (th < -Math.PI) th += 2 * Math.PI; th *= sn;
    return { nx: Math.floor(ra * Math.sin(th) + XO + 0.5), ny: Math.floor(ro - ra * Math.cos(th) + YO + 0.5) };
  }

  // 중기기온 지점(위도, 경도, 지점코드)
  const MID_TA = [
    ['서울', 37.57, 126.98, '11B10101'], ['인천', 37.46, 126.71, '11B20201'], ['수원', 37.26, 127.03, '11B20601'], ['파주', 37.76, 126.78, '11B20305'],
    ['이천', 37.27, 127.44, '11B20701'], ['평택', 36.99, 127.09, '11B20606'], ['춘천', 37.88, 127.73, '11D10301'], ['원주', 37.34, 127.92, '11D10401'],
    ['강릉', 37.75, 128.88, '11D20501'], ['속초', 38.21, 128.59, '11D20401'], ['대전', 36.35, 127.38, '11C20401'], ['세종', 36.48, 127.29, '11C20404'],
    ['홍성', 36.60, 126.66, '11C20104'], ['서산', 36.78, 126.45, '11C20101'], ['천안', 36.81, 127.11, '11C20301'], ['청주', 36.64, 127.49, '11C10301'],
    ['충주', 36.99, 127.93, '11C10101'], ['광주', 35.16, 126.85, '11F20501'], ['목포', 34.81, 126.39, '21F20801'], ['여수', 34.76, 127.66, '11F20401'],
    ['전주', 35.82, 127.15, '11F10201'], ['군산', 35.97, 126.74, '21F10501'], ['대구', 35.87, 128.60, '11H10701'], ['안동', 36.57, 128.73, '11H10501'],
    ['포항', 36.02, 129.34, '11H10201'], ['울릉', 37.48, 130.90, '11E00101'], ['부산', 35.18, 129.08, '11H20201'], ['울산', 35.54, 129.31, '11H20101'],
    ['창원', 35.23, 128.68, '11H20301'], ['진주', 35.18, 128.11, '11H20701'], ['통영', 34.85, 128.43, '11H20401'], ['제주', 33.50, 126.53, '11G00201'],
    ['서귀포', 33.25, 126.56, '11G00401']
  ];
  function landReg(ta) {
    if (ta.startsWith('11B')) return '11B00000';
    if (ta.startsWith('11D1')) return '11D10000';
    if (ta.startsWith('11D2')) return '11D20000';
    if (ta.startsWith('11C2')) return '11C20000';
    if (ta.startsWith('11C1')) return '11C10000';
    if (/^(11|21)F2/.test(ta)) return '11F20000';
    if (/^(11|21)F1/.test(ta)) return '11F10000';
    if (ta.startsWith('11H1') || ta.startsWith('11E')) return '11H10000';
    if (ta.startsWith('11H2')) return '11H20000';
    if (ta.startsWith('11G')) return '11G00000';
    return '11B00000';
  }
  function midRegion(lat, lon) {
    let best = MID_TA[0], bd = 1e9;
    for (const r of MID_TA) { const d = dist(lat, lon, r[1], r[2]); if (d < bd) { bd = d; best = r; } }
    return { ta: best[3], land: landReg(best[3]) };
  }

  const KMA = 'https://apis.data.go.kr/1360000/';
  async function kmaGet(path, params) {
    const key = window.NativeApi ? window.NativeApi.kmaKey() : (window.__KMA_KEY || '');
    if (!key) throw new Error('기상청 인증키가 설정되지 않았어요');
    const q = Object.entries(Object.assign({ serviceKey: key, dataType: 'JSON', pageNo: 1 }, params))
      .map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    let json;
    try { json = await getJson(KMA + path + '?' + q, {}, 3); }
    catch (e) { throw new Error('기상청 서버 응답이 없어요'); }
    const h = json && json.response && json.response.header;
    if (!h) throw new Error('기상청 응답 형식 오류');
    if (h.resultCode === '03') return null;
    if (h.resultCode !== '00') throw new Error('기상청 오류: ' + h.resultMsg);
    const it = json.response.body.items.item;
    return Array.isArray(it) ? it : [it];
  }

  const PTY = { 1: 63, 2: 66, 3: 73, 4: 80, 5: 51, 6: 66, 7: 71 };
  const SKY = { 1: 0, 3: 2, 4: 3 };
  function pcp(v) {
    if (v == null || v === '' || v === '강수없음' || v === '0') return 0;
    if (/미만/.test(v)) return 0.5;
    const m = String(v).match(/([\d.]+)\s*~\s*([\d.]+)/);
    if (m) return (+m[1] + +m[2]) / 2;
    const n = parseFloat(v); return isNaN(n) ? 0 : n;
  }
  function wfCode(t) {
    if (!t) return null;
    if (/소나기/.test(t)) return 80;
    if (/비\/눈|눈\/비|진눈/.test(t)) return 66;
    if (/눈/.test(t)) return 73;
    if (/비/.test(t)) return 63;
    if (/흐림/.test(t)) return 3;
    if (/구름/.test(t)) return 2;
    if (/맑음/.test(t)) return 0;
    return 3;
  }

  function vilBase(now) {
    // 02,05,...,23시 발표, 10분 이후 제공
    const bases = [2, 5, 8, 11, 14, 17, 20, 23];
    const mins = now.h * 60 + now.mi;
    let b = null;
    for (const x of bases) if (mins >= x * 60 + 10) b = x;
    if (b == null) return { date: addDays(dayKey(now), -1), time: '2300' };
    return { date: dayKey(now), time: pad(b) + '00' };
  }

  async function kmaFetch(loc) {
    const now = kst();
    const { nx, ny } = toGrid(loc.lat, loc.lon);
    const today = dayKey(now);
    const vb = vilBase(now);
    let usedBase = vb;
    const jobs = [];
    jobs.push(kmaGet('VilageFcstInfoService_2.0/getVilageFcst', { numOfRows: 1500, base_date: vb.date, base_time: vb.time, nx, ny }));
    const early = vb.date === today && vb.time !== '0200';
    jobs.push(early ? kmaGet('VilageFcstInfoService_2.0/getVilageFcst', { numOfRows: 400, base_date: today, base_time: '0200', nx, ny }).catch(() => null) : Promise.resolve(null));
    // 초단기실황: 매시 정각 관측, 40분 이후 제공
    const ob = kst(Date.now() - 40 * 60e3);
    jobs.push(kmaGet('VilageFcstInfoService_2.0/getUltraSrtNcst', { numOfRows: 20, base_date: dayKey(ob), base_time: pad(ob.h) + '00', nx, ny })
      .then(r => r || kmaGet('VilageFcstInfoService_2.0/getUltraSrtNcst', { numOfRows: 20, base_date: dayKey(kst(ob.ms - 3600e3)), base_time: pad(kst(ob.ms - 3600e3).h) + '00', nx, ny }))
      .catch(() => null));
    const mr = midRegion(loc.lat, loc.lon);
    jobs.push(midFetch(mr).catch(() => null));
    let [vil, vil02, ncst, mid] = await Promise.all(jobs);
    if (!vil) { // 직전 발표로 재시도
      const prev = kst(Date.UTC(+vb.date.slice(0, 4), +vb.date.slice(4, 6) - 1, +vb.date.slice(6, 8), +vb.time.slice(0, 2) - 9 - 3, 30));
      const pb = vilBase(prev);
      usedBase = pb;
      vil = await kmaGet('VilageFcstInfoService_2.0/getVilageFcst', { numOfRows: 1500, base_date: pb.date, base_time: pb.time, nx, ny });
    }
    if (!vil) throw new Error('기상청 예보 자료가 아직 없어요');

    // 시간별 병합(최신 발표 우선)
    const H = {};
    const dayMinMax = {};
    const put = (items, override) => {
      for (const it of items || []) {
        const k = it.fcstDate + it.fcstTime.slice(0, 2);
        if (it.category === 'TMN' || it.category === 'TMX') {
          const o = dayMinMax[it.fcstDate] = dayMinMax[it.fcstDate] || {};
          if (override || o[it.category] == null) o[it.category] = parseFloat(it.fcstValue);
          continue;
        }
        const h = H[k] = H[k] || {};
        if (override || h[it.category] == null) h[it.category] = it.fcstValue;
      }
    };
    put(vil02, false); put(vil, true);
    const hours = Object.keys(H).sort().map(k => {
      const h = H[k];
      const pty = +h.PTY || 0;
      return { k, tp: h.TMP != null ? +h.TMP : null, wc: pty ? PTY[pty] : SKY[+h.SKY] ?? null, pop: h.POP != null ? +h.POP : null, pr: pcp(h.PCP), prLt: /미만/.test(h.PCP || ''), rh: h.REH != null ? +h.REH : null, ws: h.WSD != null ? +h.WSD : null };
    }).filter(h => h.tp != null);

    // 일별(단기)
    const days = [];
    const byDay = {};
    for (const h of hours) (byDay[h.k.slice(0, 8)] = byDay[h.k.slice(0, 8)] || []).push(h);
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const hs = byDay[d] || [];
      const mm = dayMinMax[d] || {};
      if (hs.length >= 12 || (i === 0 && hs.length)) {
        const tps = hs.map(h => h.tp);
        const daytime = hs.filter(h => +h.k.slice(8) >= 6 && +h.k.slice(8) <= 20);
        const wet = daytime.filter(h => h.wc != null && h.wc >= 51);
        let wc;
        if (wet.length) wc = mode(wet.map(h => h.wc));
        else wc = mode((daytime.length ? daytime : hs).map(h => h.wc).filter(x => x != null));
        days.push({ d, wc, mx: mm.TMX ?? Math.max(...tps), mn: mm.TMN ?? Math.min(...tps), pop: Math.max(...hs.map(h => h.pop ?? 0)), pr: round1(hs.reduce((s, h) => s + (h.pr || 0), 0)) });
      } else if (mid && mid.days[d]) {
        days.push(Object.assign({ d }, mid.days[d]));
      } else if (hs.length) {
        const tps = hs.map(h => h.tp);
        days.push({ d, wc: mode(hs.map(h => h.wc)), mx: mm.TMX ?? Math.max(...tps), mn: mm.TMN ?? Math.min(...tps), pop: Math.max(...hs.map(h => h.pop ?? 0)), pr: null });
      }
    }

    // 현재
    const curH = hours.find(h => h.k === hourKey(now)) || hours.find(h => h.k > hourKey(now)) || hours[0];
    const cur = { tp: curH.tp, rh: curH.rh, ws: curH.ws, wc: curH.wc, pop: curH.pop, pr: curH.pr };
    if (ncst) {
      const o = {}; ncst.forEach(i => o[i.category] = i.obsrValue);
      if (o.T1H != null) cur.tp = +o.T1H;
      if (o.REH != null) cur.rh = +o.REH;
      if (o.WSD != null) cur.ws = +o.WSD;
      if (o.PTY != null && +o.PTY) cur.wc = PTY[+o.PTY];
      if (o.RN1 != null) cur.pr = pcp(o.RN1);
      cur.observed = true;
    }
    cur.fl = feels(cur.tp, cur.ws, cur.rh);
    const tdy = days.find(d => d.d === today);
    if (tdy) {
      const curHr = hours.filter(h => h.k.startsWith(today) && h.k >= hourKey(now));
      tdy.popRest = curHr.length ? Math.max(...curHr.map(h => h.pop ?? 0)) : tdy.pop;
      if (cur.tp != null) { tdy.mx = Math.max(tdy.mx, cur.tp); tdy.mn = Math.min(tdy.mn, cur.tp); }
    }
    return { cur, hours, days, base: usedBase, grid: { nx, ny } };
  }

  async function midFetch(reg) {
    const now = kst();
    // 06시·18시 발표. 최신부터 거꾸로 시도
    const cands = [];
    let t = now.h >= 18 ? { d: dayKey(now), h: '1800' } : now.h >= 6 ? { d: dayKey(now), h: '0600' } : { d: addDays(dayKey(now), -1), h: '1800' };
    for (let i = 0; i < 3; i++) {
      cands.push(t);
      t = t.h === '1800' ? { d: t.d, h: '0600' } : { d: addDays(t.d, -1), h: '1800' };
    }
    for (const c of cands) {
      const tmFc = c.d + c.h;
      const [land, ta] = await Promise.all([
        kmaGet('MidFcstInfoService/getMidLandFcst', { numOfRows: 10, regId: reg.land, tmFc }),
        kmaGet('MidFcstInfoService/getMidTa', { numOfRows: 10, regId: reg.ta, tmFc })
      ]);
      if (!land || !ta) continue;
      const L = land[0], T = ta[0], days = {};
      for (let n = 3; n <= 10; n++) {
        if (T['taMax' + n] == null) continue;
        const d = addDays(c.d, n);
        const am = L['wf' + n + 'Am'], pm = L['wf' + n + 'Pm'], one = L['wf' + n];
        const cAm = wfCode(am), cPm = wfCode(pm), c1 = wfCode(one);
        const wc = c1 != null ? c1 : (cAm != null && cAm >= 51 ? cAm : (cPm ?? cAm));
        const pop = L['rnSt' + n] != null ? L['rnSt' + n] : Math.max(L['rnSt' + n + 'Am'] ?? 0, L['rnSt' + n + 'Pm'] ?? 0);
        days[d] = { wc, mx: +T['taMax' + n], mn: +T['taMin' + n], pop: +pop, pr: null };
      }
      return { days, tmFc };
    }
    return null;
  }

  // ---------- 노르웨이 기상청 MET Norway (api.met.no, CC BY 4.0, 상업 이용 가능) ----------
  // 이용 조건: 앱을 알아볼 수 있는 User-Agent 필수, 좌표는 소수점 4자리까지, 출처 표기
  const MET_SYM = { clearsky: 0, fair: 1, partlycloudy: 2, cloudy: 3, fog: 45, lightrain: 61, rain: 63, heavyrain: 65, lightrainshowers: 80, rainshowers: 81, heavyrainshowers: 82, lightsleet: 66, sleet: 66, heavysleet: 67, lightsleetshowers: 66, sleetshowers: 66, heavysleetshowers: 67, lightsnow: 71, snow: 73, heavysnow: 75, lightsnowshowers: 85, snowshowers: 85, heavysnowshowers: 86 };
  function metCode(sym) {
    if (!sym) return null;
    const s = sym.split('_')[0];
    if (/thunder/.test(s)) return 95;
    return MET_SYM[s] ?? 3;
  }
  // 노르웨이 MET·미국 GFS 는 우리 서버(Cloudflare 워커)를 거친다. 워커가 MET 이용 조건(User-Agent·Expires·If-Modified-Since)을 지킨다.
  const API = 'https://today-weather.k-rebirth7-03a.workers.dev';
  async function metFetch(loc) {
    const url = `${API}/v1/met?lat=${loc.lat.toFixed(4)}&lon=${loc.lon.toFixed(4)}`;
    let j;
    try { j = await getJson(url, {}, 2); } catch (e) { throw new Error('노르웨이 기상청 자료를 받지 못했어요'); }
    const ts = j.properties.timeseries;
    const hours = [], byDay = {};
    for (const e of ts) {
      const t = kst(Date.parse(e.time));
      const k = hourKey(t), d = dayKey(t);
      const inst = e.data.instant.details;
      const n1 = e.data.next_1_hours, n6 = e.data.next_6_hours;
      const n = n1 || n6;
      const wc = metCode(n && n.summary && n.summary.symbol_code);
      if (n1) hours.push({ k, tp: inst.air_temperature, wc, pop: null, pr: n1.details.precipitation_amount ?? 0, rh: inst.relative_humidity, ws: inst.wind_speed });
      const b = byDay[d] = byDay[d] || { tps: [], codes: [], pr: 0, prHours: new Set() };
      b.tps.push(inst.air_temperature);
      if (t.h >= 6 && t.h <= 20 && wc != null) b.codes.push(wc);
      if (n1) { b.pr += n1.details.precipitation_amount || 0; b.prHours.add(t.h); }
      else if (n6 && !b.prHours.has(t.h)) { b.pr += n6.details.precipitation_amount || 0; for (let i = 0; i < 6; i++) b.prHours.add(t.h + i); }
    }
    const today = dayKey(kst());
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i), b = byDay[d];
      if (!b || !b.tps.length) continue;
      const wet = b.codes.filter(c => c >= 51);
      days.push({ d, wc: wet.length ? mode(wet) : mode(b.codes.length ? b.codes : [3]), mx: Math.max(...b.tps), mn: Math.min(...b.tps), pop: null, pr: round1(b.pr), partial: i === 0 });
    }
    const f = ts[0].data.instant.details;
    const c0 = hours[0] || {};
    const cur = { tp: f.air_temperature, rh: f.relative_humidity, ws: f.wind_speed, wc: c0.wc, pop: null, pr: c0.pr };
    cur.fl = feels(cur.tp, cur.ws, cur.rh);
    return { cur, hours, days, updated: Date.parse(j.properties.meta.updated_at) };
  }

  // ---------- 미국 NOAA GFS (공공 도메인) ----------
  // 워커가 6시간마다 NOMADS 에서 한국 영역만 잘라 만든 3시간 간격 자료. 없거나 오래되면 503 → 이 기관 행을 숨긴다(가짜 값 금지).
  class Unavailable extends Error { }
  function gfsCode(h) {
    if (h.p != null && h.p >= 0.3) return h.s ? 73 : (h.p >= 3 ? 63 : 61);
    if (h.c == null) return null;
    return h.c < 25 ? 0 : h.c < 65 ? 2 : 3;
  }
  async function gfsFetch(loc) {
    let body;
    try { body = await U.httpGet(`${API}/v1/gfs?lat=${loc.lat.toFixed(4)}&lon=${loc.lon.toFixed(4)}`); }
    catch (e) { throw new Unavailable('미국 GFS 자료 준비 중'); }
    const j = JSON.parse(body);
    if (!j.hours || !j.hours.length) throw new Unavailable(j.error || '미국 GFS 자료 없음');
    const hours = j.hours.map(h => { const t = kst(Date.parse(h.time)); return { k: hourKey(t), ms: Date.parse(h.time), tp: h.t, wc: gfsCode(h), pop: null, pr: h.p, cc: h.c }; });
    const today = dayKey(kst());
    const byDay = {};
    for (const h of hours) (byDay[h.k.slice(0, 8)] = byDay[h.k.slice(0, 8)] || []).push(h);
    const days = [];
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i), hs = byDay[d];
      if (!hs || hs.length < 3) continue;
      const tps = hs.map(h => h.tp);
      const pr = hs.reduce((a, h) => a + (h.pr || 0), 0);
      const daytime = hs.filter(h => +h.k.slice(8) >= 6 && +h.k.slice(8) <= 21);
      const wet = daytime.filter(h => h.wc != null && h.wc >= 51);
      days.push({ d, wc: wet.length ? mode(wet.map(h => h.wc)) : mode((daytime.length ? daytime : hs).map(h => h.wc).filter(x => x != null)), mx: Math.max(...tps), mn: Math.min(...tps), pop: null, pr: round1(pr), partial: hs.length < 8 });
    }
    // 현재: 앞뒤 스텝 사이 직선 보간(기온), 날씨는 가까운 스텝
    const now = Date.now();
    let a = hours[0], b = hours[0];
    for (let i = 0; i < hours.length - 1; i++) if (hours[i].ms <= now && hours[i + 1].ms > now) { a = hours[i]; b = hours[i + 1]; break; }
    const w = b.ms > a.ms ? (now - a.ms) / (b.ms - a.ms) : 0;
    const near = w < 0.5 ? a : b;
    const cur = { tp: a.tp + (b.tp - a.tp) * w, wc: near.wc, pop: null, pr: b.pr };
    // 3시간 간격 자료를 시간별 화면에서도 쓸 수 있게 3시간 단위 키만 둔다
    return { cur, hours: hours.filter(h => h.ms >= now - 3 * 3600e3), days, updated: Date.parse(j.runTime), run: j.run, step: 3 };
  }

  // 비교하는 기관(원본 자료 기준). 노르웨이 MET 은 한국에서 ECMWF 기반이라 유럽을 따로 세지 않는다.
  const AGENCIES = [
    { k: 'kma', n: '한국 기상청', short: '기상청', en: 'KMA', color: '#4da3ff', model: '기상청 단기·중기예보', credit: '한국 기상청 · 공공데이터포털 (공공누리 제1유형)' },
    { k: 'metno', n: '노르웨이 MET', short: '노르웨이', en: '유럽 ECMWF 기반', color: '#ff6b6b', model: 'MET Norway Locationforecast · 한국 지역은 ECMWF 고해상도 모델 기반', credit: 'Data from MET Norway (api.met.no) · CC BY 4.0' },
    { k: 'gfs', n: '미국 NOAA', short: '미국', en: 'GFS', color: '#b18cff', model: 'NOAA NCEP GFS 0.25° 전 지구 모델', credit: 'NOAA NCEP GFS · 공공 도메인' }
  ];
  function fetchAgency(k, loc) { return k === 'kma' ? kmaFetch(loc) : k === 'gfs' ? gfsFetch(loc) : metFetch(loc); }

  function mode(arr) {
    const c = {}; let best = arr[0], bc = 0;
    for (const v of arr) { c[v] = (c[v] || 0) + 1; if (c[v] > bc) { bc = c[v]; best = v; } }
    return best;
  }
  const round1 = v => Math.round(v * 10) / 10;

  // ---------- 어제 같은 시각 기온(초단기실황, 최근 24시간만 제공 → 실패하면 생략) ----------
  async function yesterdayTemp(loc) {
    const { nx, ny } = toGrid(loc.lat, loc.lon);
    const t = kst(Date.now() - 23 * 3600e3 - 20 * 60e3);
    try {
      const r = await kmaGet('VilageFcstInfoService_2.0/getUltraSrtNcst', { numOfRows: 20, base_date: dayKey(t), base_time: pad(t.h) + '00', nx, ny });
      const o = (r || []).find(i => i.category === 'T1H');
      return o ? +o.obsrValue : null;
    } catch (e) { return null; }
  }

  // ---------- 미세먼지(에어코리아) ----------
  const AIR = 'https://apis.data.go.kr/B552584/';
  async function airGet(path, params) {
    const key = window.NativeApi ? window.NativeApi.kmaKey() : (window.__KMA_KEY || '');
    const q = Object.entries(Object.assign({ serviceKey: key, returnType: 'json', pageNo: 1 }, params)).map(([k, v]) => k + '=' + encodeURIComponent(v)).join('&');
    let body;
    try { body = await U.httpGet(AIR + path + '?' + q); } catch (e) { throw new Error('에어코리아 서버 응답이 없어요'); }
    if (/SERVICE_KEY_IS_NOT_REGISTERED|등록되지 않은/.test(body)) throw new Error('미세먼지 서비스 이용 신청이 필요해요');
    const j = JSON.parse(body);
    const items = j.response && j.response.body && j.response.body.items;
    if (!items) throw new Error('미세먼지 자료가 없어요');
    return items;
  }
  async function stations() {
    const c = U.store.get('airStations', null);
    if (c && Date.now() - c.at < 7 * 864e5 && c.list.length) return c.list;
    const items = await airGet('MsrstnInfoInqireSvc/getMsrstnList', { numOfRows: 1000 });
    const list = items.map(i => ({ n: i.stationName, lat: +i.dmX, lon: +i.dmY })).filter(x => x.lat && x.lon);
    U.store.set('airStations', { at: Date.now(), list });
    return list;
  }
  const pm10Grade = v => v == null ? null : v <= 30 ? 1 : v <= 80 ? 2 : v <= 150 ? 3 : 4;
  const pm25Grade = v => v == null ? null : v <= 15 ? 1 : v <= 35 ? 2 : v <= 75 ? 3 : 4;
  async function airFetch(loc) {
    const list = await stations();
    let best = null, bd = 1e9;
    for (const s of list) { const d = dist(loc.lat, loc.lon, s.lat, s.lon); if (d < bd) { bd = d; best = s; } }
    if (!best) throw new Error('가까운 측정소가 없어요');
    const items = await airGet('ArpltnInforInqireSvc/getMsrstnAcctoRltmMesureDnsty', { numOfRows: 1, stationName: best.n, dataTerm: 'DAILY', ver: '1.3' });
    const it = items[0] || {};
    const n = v => (v == null || v === '-' || v === '') ? null : +v;
    const pm10 = n(it.pm10Value), pm25 = n(it.pm25Value);
    return { station: best.n, pm10, pm25, g10: pm10Grade(pm10), g25: pm25Grade(pm25), time: it.dataTime || '' };
  }

  // ---------- 일출·일몰(NOAA 계산식, 인터넷 불필요) ----------
  function sunTimes(lat, lon, ms = Date.now()) {
    const t = kst(ms);
    const N = Math.floor((Date.UTC(t.y, t.m - 1, t.d) - Date.UTC(t.y, 0, 0)) / 864e5);
    const rad = Math.PI / 180;
    const calc = rise => {
      const lngHour = lon / 15;
      const tt = N + ((rise ? 6 : 18) - lngHour) / 24;
      const M = 0.9856 * tt - 3.289;
      let L = M + 1.916 * Math.sin(M * rad) + 0.020 * Math.sin(2 * M * rad) + 282.634; L = (L + 360) % 360;
      let RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad; RA = (RA + 360) % 360;
      RA = (RA + (Math.floor(L / 90) * 90 - Math.floor(RA / 90) * 90)) / 15;
      const sinDec = 0.39782 * Math.sin(L * rad), cosDec = Math.cos(Math.asin(sinDec));
      const cosH = (Math.cos(90.833 * rad) - sinDec * Math.sin(lat * rad)) / (cosDec * Math.cos(lat * rad));
      if (cosH > 1 || cosH < -1) return null;
      let H = rise ? 360 - Math.acos(cosH) / rad : Math.acos(cosH) / rad; H /= 15;
      const T = H + RA - 0.06571 * tt - 6.622;
      let UT = (T - lngHour + 24) % 24;
      const local = (UT + 9) % 24;
      return local;
    };
    const f = h => h == null ? null : { h: Math.floor(h), m: Math.floor((h % 1) * 60) };
    const r = f(calc(true)), s = f(calc(false));
    return { rise: r, set: s };
  }

  async function quickTemps(locs) {
    // 저장 지역 목록용: 기상청 초단기실황 기온
    return Promise.all(locs.map(async l => {
      const { nx, ny } = toGrid(l.lat, l.lon);
      const ob = kst(Date.now() - 40 * 60e3);
      try {
        const r = await kmaGet('VilageFcstInfoService_2.0/getUltraSrtNcst', { numOfRows: 20, base_date: dayKey(ob), base_time: pad(ob.h) + '00', nx, ny });
        const o = {}; (r || []).forEach(i => o[i.category] = i.obsrValue);
        return o.T1H != null ? { tp: +o.T1H, wc: +o.PTY ? PTY[+o.PTY] : null } : null;
      } catch (e) { return null; }
    }));
  }

  window.Sources = { fetchKma: kmaFetch, fetchAgency, AGENCIES, Unavailable, yesterdayTemp, airFetch, sunTimes, toGrid, quickTemps };
})();
