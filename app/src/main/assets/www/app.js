// 오늘날씨 비교 리뉴얼: 지역 비교 · 상세 · 알림 · 설정(PRO)
(function () {
  const { kst, dayKey, hourKey, addDays, dowOf, DOW, store, wcText, esc, dist, pad } = U;
  const $ = s => document.querySelector(s);
  const N = window.NativeApi || null;
  const DEFAULT_PLACE = { name: '서울 중구', sub: '명동', lat: 37.5636, lon: 126.9834 };
  const FREE_LIMIT = 2;
  const TTL = 30 * 60e3;

  const st = {
    tab: 'home', detail: null,
    pro: N && N.isPro ? !!N.isPro() : store.get('proPreview', false),
    gpsOn: store.get('gpsOn', true),
    gpsPlace: store.get('gpsPlace', null),
    saved: store.get('saved', []),
    unit: store.get('unit', 'C'),
    alerts: store.get('alerts', { rain: true, commute: true, heatcold: false, off: {} }),
    data: {}, ag: {}, air: {}, yday: {}, agView: 'today',
    cache: store.get('cache2', {}),
    overlay: null, query: '', results: null, searching: false,
    locating: false, adVisible: false
  };

  // ---------- 지역 ----------
  const locKey = p => p.lat.toFixed(3) + ',' + p.lon.toFixed(3);
  function baseRegion() {
    if (st.gpsOn && st.gpsPlace) return Object.assign({ gps: true }, st.gpsPlace);
    return null;
  }
  function allRegions() {
    const b = baseRegion();
    const list = b ? [b] : [];
    st.saved.forEach(s => { if (!b || dist(b.lat, b.lon, s.lat, s.lon) > 0.5) list.push(s); });
    if (!list.length) list.push(DEFAULT_PLACE);
    return list;
  }
  const regions = () => st.pro ? allRegions() : allRegions().slice(0, FREE_LIMIT);
  const fullName = r => r.name + (r.sub ? ' ' + r.sub : '');
  const shortName = r => (r.name || '').split(' ').slice(-1)[0] || r.name;

  const SHORT = { '서울특별시': '서울', '부산광역시': '부산', '대구광역시': '대구', '인천광역시': '인천', '광주광역시': '광주', '대전광역시': '대전', '울산광역시': '울산', '세종특별자치시': '세종', '경기도': '경기', '강원도': '강원', '강원특별자치도': '강원', '충청북도': '충북', '충청남도': '충남', '전라북도': '전북', '전북특별자치도': '전북', '전라남도': '전남', '경상북도': '경북', '경상남도': '경남', '제주특별자치도': '제주', '제주도': '제주' };
  function addrName(a) {
    const line = (a.line || '').replace(/^대한민국\s*/, '');
    const toks = line.split(/\s+/).filter(Boolean);
    let name = '', sub = '';
    if (toks.length && (SHORT[toks[0]] || /[도시]$/.test(toks[0]))) {
      const parts = [SHORT[toks[0]] || toks[0]];
      let i = 1;
      while (i < toks.length && /(시|군|구)$/.test(toks[i]) && parts.length < 3) { parts.push(toks[i]); i++; }
      name = parts.join(' ');
      for (; i < toks.length; i++) if (/(동|읍|면|리)$/.test(toks[i]) || /\d+가$/.test(toks[i])) { sub = toks[i]; break; }
    }
    if (!name) {
      name = [SHORT[a.admin] || a.admin, a.locality !== a.admin ? a.locality : '', a.subLocality].filter(Boolean).join(' ');
      sub = a.thoroughfare || '';
    }
    return { name: (name || a.feature || '알 수 없는 곳').trim(), sub };
  }

  async function locate(interactive) {
    if (!N) { st.gpsPlace = { name: '서울 강남구', sub: '역삼동', lat: 37.5006, lon: 127.0364 }; return true; }
    st.locating = true; render();
    const r = await U.nativeCall('getLocation');
    st.locating = false;
    if (!r.ok) {
      const e = (r.data && r.data.error) || '';
      if (e === 'denied' && (interactive || !st.gpsPlace)) showLocDenied(r.data.permanent);
      else if (e === 'off') toast('기기의 위치 서비스를 켜 주세요');
      else if (interactive) toast('현재 위치를 찾지 못했어요');
      render(); return false;
    }
    const { lat, lon } = r.data;
    const prev = st.gpsPlace;
    const nm = prev && dist(prev.lat, prev.lon, lat, lon) < 1 ? { name: prev.name, sub: prev.sub } : { name: '현재 위치', sub: '' };
    st.gpsPlace = { name: nm.name, sub: nm.sub, lat, lon }; store.set('gpsPlace', st.gpsPlace);
    U.nativeCall('reverseGeocode', lat, lon).then(g => {
      if (g.ok && g.data && st.gpsPlace && st.gpsPlace.lat === lat) {
        const a = addrName(g.data); st.gpsPlace.name = a.name; st.gpsPlace.sub = a.sub; store.set('gpsPlace', st.gpsPlace); render(); syncNative();
      }
    });
    return true;
  }

  // ---------- 데이터 ----------
  function slot(r) {
    const k = locKey(r);
    if (!st.data[k]) {
      const c = st.cache[k];
      st.data[k] = c ? { status: 'ok', d: c.d, at: c.at } : { status: 'idle' };
    }
    return st.data[k];
  }
  function saveCache(r, d, at) {
    const k = locKey(r);
    st.cache[k] = { d, at };
    const keys = Object.keys(st.cache).sort((a, b) => st.cache[b].at - st.cache[a].at);
    keys.slice(8).forEach(x => delete st.cache[x]);
    store.set('cache2', st.cache);
  }
  async function load(r, force) {
    const s = slot(r);
    if (s.status === 'loading' || s.busy) return;
    if (!force && s.status === 'ok' && Date.now() - s.at < TTL) return;
    s.busy = true;
    if (s.status !== 'ok') s.status = 'loading';
    render();
    try {
      const d = await Sources.fetchKma(r);
      Object.assign(s, { status: 'ok', d, at: Date.now(), err: null });
      saveCache(r, d, s.at);
    } catch (e) {
      if (s.status !== 'ok') Object.assign(s, { status: 'err', err: e.message || '불러오지 못했어요' });
    }
    s.busy = false;
    render();
  }
  async function loadYday(r) {
    const k = locKey(r);
    if (st.yday[k] !== undefined) return;
    st.yday[k] = null;
    const v = await Sources.yesterdayTemp(r);
    st.yday[k] = v; render();
  }
  async function loadAir(r, force) {
    const k = locKey(r);
    const a = st.air[k];
    if (a && !force && (a.status === 'loading' || (a.status === 'ok' && Date.now() - a.at < TTL))) return;
    st.air[k] = { status: 'loading' }; render();
    try { st.air[k] = { status: 'ok', d: await Sources.airFetch(r), at: Date.now() }; }
    catch (e) { st.air[k] = { status: 'err', err: e.message }; }
    render();
  }
  // 해외 기관 예보(지역별): 노르웨이 MET, 미국 GFS. GFS 배치 자료가 없으면 status 'na' → 행을 숨김
  function agSlot(k, r) {
    if (k === 'kma') return slot(r);
    const m = st.ag[k] = st.ag[k] || {}; const key = locKey(r);
    return m[key] || (m[key] = { status: 'idle' });
  }
  async function loadAgency(k, r, force) {
    const s = agSlot(k, r);
    if (s.busy) return;
    if (!force && (s.status === 'ok' || s.status === 'na') && Date.now() - s.at < (s.status === 'na' ? 10 * 60e3 : TTL)) return;
    s.busy = true; if (s.status !== 'ok') s.status = 'loading'; render();
    try { Object.assign(s, { status: 'ok', d: await Sources.fetchAgency(k, r), at: Date.now(), err: null }); }
    catch (e) {
      if (e instanceof Sources.Unavailable) Object.assign(s, { status: 'na', d: null, at: Date.now(), err: e.message });
      else if (s.status !== 'ok') Object.assign(s, { status: 'err', err: e.message || '불러오지 못했어요', at: Date.now() });
    }
    s.busy = false; render();
  }
  const loadForeign = (r, force) => { if (r) { loadAgency('metno', r, force); loadAgency('gfs', r, force); } };
  async function loadAll(force) {
    const rs = regions();
    syncNative();
    if (rs[0]) loadYday(rs[0]);
    loadForeign(rs[0], force);
    if (st.detail != null && rs[st.detail]) loadForeign(rs[st.detail], force);
    await Promise.all(rs.map(r => load(r, force)));
  }
  async function refresh(force) {
    if (st.gpsOn) await locate(false);
    await loadAll(force);
  }

  // ---------- 표시 도구 ----------
  const T = v => v == null || isNaN(v) ? '–' : Math.round(st.unit === 'F' ? v * 9 / 5 + 32 : v) + '°';
  const dT = v => Math.round(st.unit === 'F' ? v * 9 / 5 : v);
  const nowK = () => hourKey(kst());
  const today = () => dayKey(kst());
  const isNight = k => { const h = +k.slice(8, 10); return h < 6 || h >= 19; };
  const mm = (pr, lt) => pr == null || pr < 0.1 ? '' : lt ? '1㎜↓' : (pr >= 10 ? Math.round(pr) : Math.round(pr * 10) / 10) + '㎜';
  const todayOf = d => d && d.days && d.days.find(x => x.d === today());
  const ampm = h => (h < 12 ? '오전 ' : '오후 ') + (h % 12 === 0 ? 12 : h % 12) + '시';
  function issuedText(d) {
    if (!d || !d.base) return '';
    return ampm(+d.base.time.slice(0, 2)) + ' 발표 기준';
  }
  function dateLine() {
    const t = kst();
    return `${t.m}월 ${t.d}일 ${DOW[t.dow]}요일`;
  }
  const lineIcon = (code, size, night) => { const i = Icons.line(code, size, night); return `<div class="sun" style="background:${i.bg}">${i.svg}</div>`; };

  // 옷차림: 체감온도 구간 + 바람·비 보정
  function outfit(d) {
    const c = d.cur, t = todayOf(d) || {};
    const fl = c.fl != null ? c.fl : c.tp;
    const low = Math.min(fl, t.mn != null ? t.mn : fl);
    let main;
    if (low <= -5) main = '롱패딩에 목도리·장갑까지';
    else if (low <= 0) main = '패딩이나 두꺼운 코트에 목도리';
    else if (low <= 5) main = '코트에 니트, 히트텍을 받쳐 입으세요';
    else if (low <= 9) main = '트렌치코트나 야상에 니트';
    else if (low <= 13) main = '자켓이나 가디건에 긴팔';
    else if (low <= 17) main = '얇은 가디건이나 맨투맨';
    else if (low <= 22) main = '긴팔 티셔츠나 얇은 셔츠';
    else if (low <= 26) main = '반팔에 얇은 셔츠 하나';
    else main = '반팔·반바지처럼 시원하게';
    const extra = [];
    if ((c.ws || 0) >= 5) extra.push(`바람이 ${c.ws >= 9 ? '세서' : '차서'} 체감은 ${T(fl)}예요`);
    else if (c.tp != null && fl != null && Math.round(c.tp) - Math.round(fl) >= 2) extra.push(`체감은 ${T(fl)}예요`);
    if (t.mx != null && t.mn != null && t.mx - t.mn >= 10) extra.push('일교차가 커서 겉옷을 꼭 챙기세요');
    const wet = d.hours.some(h => h.k.startsWith(today()) && h.k >= nowK() && h.wc != null && h.wc >= 51);
    if (wet) extra.push('비 소식이 있어 젖어도 괜찮은 신발이 좋아요');
    return main + '. ' + (extra.length ? extra.join(', ') + '.' : '');
  }
  // 우산: 오늘 남은 시간 강수확률·강수 형태
  function umbrella(d) {
    const hs = d.hours.filter(h => h.k.startsWith(today()) && h.k >= nowK());
    const t = todayOf(d) || {};
    const maxPop = hs.length ? Math.max(...hs.map(h => h.pop || 0)) : (t.pop || 0);
    const first = hs.find(h => (h.wc != null && h.wc >= 51) || (h.pop || 0) >= 60);
    const snow = hs.some(h => h.wc != null && ((h.wc >= 71 && h.wc <= 77) || h.wc === 85 || h.wc === 86));
    const what = snow ? '눈' : '비';
    if (first) {
      const h = +first.k.slice(8);
      const startTxt = first.k === nowK() ? `지금 ${what}가 오고 있어요` : `${ampm(h)}쯤 ${what}가 시작돼요`;
      return { yes: true, title: '우산 챙기세요', text: `${startTxt}. 강수 확률 ${maxPop}%예요.` };
    }
    if (maxPop >= 30) return { yes: false, title: '작은 우산이면 충분해요', text: `강수 확률이 최대 ${maxPop}%예요. 접이식 우산을 챙기면 든든해요.` };
    return { yes: false, title: '우산 챙길까요?', text: `오늘은 안 챙겨도 돼요. 강수 확률 ${maxPop}%예요.` };
  }

  // ---------- 화면: 홈 ----------
  function homeView() {
    const rs = regions(), all = allRegions();
    const base = rs[0];
    const s = slot(base);
    let h = '';
    const cs = consensus(base);
    if (s.status === 'ok') {
      const d = s.d, c = d.cur, t = todayOf(d) || {};
      const yd = st.yday[locKey(base)];
      const ydTxt = yd != null && c.tp != null ? (Math.round(c.tp - yd) === 0 ? ' · 어제와 비슷해요' : ` · 어제보다 ${Math.abs(dT(c.tp - yd))}° ${c.tp > yd ? '따뜻해요' : '추워요'}`) : '';
      const kmaWet = cs.items.find(x => x.a.k === 'kma' && x.rainy);
      const others = cs.items.filter(x => x.a.k !== 'kma' && x.rainy);
      const split = !kmaWet && others.length ? ` · 그런데 <em>해외 ${others.length}곳은 ${others[0].when || '오늘'} ${others[0].snow ? '눈' : '비'}</em>라고 해요` : kmaWet && cs.items.length > 1 && !others.length ? ` · <em>해외 기관은 비 소식이 없어요</em>` : '';
      h += `<div class="hero-card"><img src="img/hero.webp" alt="">
        <div class="in">
          <div class="loc">${base.gps ? Icons.r.nav : Icons.r.pin}<span class="nm">${esc(fullName(base))}</span><span class="chip">기관 비교 무료</span></div>
          <div class="big-temp num">${c.tp != null ? Math.round(st.unit === 'F' ? c.tp * 9 / 5 + 32 : c.tp) : '–'}<sup>°</sup></div>
          <div class="cond">${wcText(c.wc)}${split || ydTxt}</div>
          <div class="hilo num">기상청 기준 최고 ${T(t.mx)} · 최저 ${T(t.mn)} · 체감 ${T(c.fl)}</div>
        </div></div>`;
    } else if (s.status === 'err') {
      h += `<div class="hero-card"><img src="img/hero.webp" alt=""><div class="in"><div class="loc">${esc(fullName(base))}</div><div class="errbox"><b>기상청 날씨를 불러오지 못했어요</b><span>${esc(s.err)}</span><button class="btn-gold" data-act="refresh">다시 시도</button></div></div></div>`;
    } else {
      h += `<div class="hero-card"><img src="img/hero.webp" alt=""><div class="in"><div class="loc">${esc(st.locating ? '현재 위치 찾는 중…' : fullName(base))}</div><div class="big-temp" style="opacity:.5">··</div><div class="cond">불러오는 중</div></div></div>`;
    }
    h += agencyCard(base, cs);
    if (s.status === 'ok') {
      const u = umbrellaAll(s.d, cs);
      h += `<div class="advice">
        <div class="glass"><div class="ic" style="background:rgba(255,157,92,.18)">${Icons.r.shirt}</div><b>오늘 옷차림</b><p>${esc(outfit(s.d) + lowRange(cs))}</p></div>
        <div class="glass"><div class="ic" style="background:rgba(77,163,255,.18)">${Icons.r.umb}</div><b>${u.title}</b><p>${esc(u.text)}</p></div>
      </div>`;
    } else if (s.status !== 'err') h += `<div class="advice"><div class="glass"><div class="sk" style="height:60px"></div></div><div class="glass"><div class="sk" style="height:60px"></div></div></div>`;
    h += `<div class="cmp-head"><b>지역 비교</b><span>${st.pro ? `보조 · PRO 무제한` : `보조 · 무료 ${rs.length} / ${FREE_LIMIT}개`}</span></div>`;
    const bt = s.status === 'ok' ? s.d.cur.tp : null;
    rs.forEach((r, i) => {
      const x = slot(r);
      if (x.status !== 'ok') {
        h += `<button class="glass city" data-act="detail" data-i="${i}"><div class="sun" style="background:rgba(255,255,255,.06)"></div><div class="mid"><b>${esc(shortName(r))}</b><small>${x.status === 'err' ? '불러오지 못했어요 · 눌러서 다시 시도' : '불러오는 중…'}</small></div></button>`;
        return;
      }
      const d = x.d, t = todayOf(d) || {};
      let chip = '<span class="diff cold">기준 지역</span>';
      if (i > 0 && bt != null && d.cur.tp != null) {
        const df = Math.round(d.cur.tp) - Math.round(bt);
        const bn = esc(shortName(base));
        chip = df === 0 ? `<span class="diff same">${bn}와 같아요</span>` : df > 0 ? `<span class="diff warm">${bn}보다 ${dT(df)}° 따뜻</span>` : `<span class="diff cold">${bn}보다 ${dT(-df)}° 추워</span>`;
      }
      h += `<button class="glass city" data-act="detail" data-i="${i}">${lineIcon(d.cur.wc, 22, isNight(nowK()))}
        <div class="mid"><b>${esc(shortName(r))}</b><small>${wcText(d.cur.wc)} · 최고 ${T(t.mx)} / 최저 ${T(t.mn)}</small></div>
        <div class="t num"><b>${T(d.cur.tp)}</b>${chip}</div></button>`;
    });
    if (!st.pro && all.length >= FREE_LIMIT) h += `<button class="add-city" data-act="pro">＋ 지역 더 비교하기 · PRO</button>`;
    else h += `<button class="add-city" data-act="add">＋ 지역 추가</button>`;
    if (!st.pro) h += `<p class="lock-note">기관 비교는 무료로 전부 봐요. 지역은 무료 2개까지, PRO는 무제한이에요.</p>`;
    if (!st.pro && all.length > FREE_LIMIT) h += `<p class="lock-note">저장한 지역 ${all.length - FREE_LIMIT}곳은 PRO에서 함께 비교돼요.</p>`;
    return h;
  }

  // ---------- 화면: 상세 ----------
  function veil(title, text, label) {
    return st.pro ? '' : `<div class="veil"><b>${title}</b>${text ? `<p>${text}</p>` : ''}<button class="btn-gold" data-act="pro">${label || 'PRO 열기'}</button></div>`;
  }
  function tempChart(hs) {
    const W = 300, H = 74, n = hs.length;
    if (n < 2) return '';
    const v = hs.map(h => h.tp), lo = Math.min(...v), hi = Math.max(...v), sp = Math.max(1, hi - lo);
    const x = i => 8 + i * (W - 16) / (n - 1), y = t => 10 + (hi - t) / sp * (H - 22);
    const pts = hs.map((h, i) => `${x(i).toFixed(1)},${y(h.tp).toFixed(1)}`).join(' ');
    const dots = hs.map((h, i) => i % 3 === 0 ? `<circle cx="${x(i).toFixed(1)}" cy="${y(h.tp).toFixed(1)}" r="3.5" fill="#f0c66d"/>` : '').join('');
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true"><defs><linearGradient id="lg" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#6fd3ff"/><stop offset="1" stop-color="#ff9d5c"/></linearGradient></defs>
      <polyline points="${pts}" fill="none" stroke="url(#lg)" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>${dots}</svg>`;
  }
  function sampleHours() { // 무료 잠금 화면 뒤에 흐리게 깔리는 예시
    const out = [];
    for (let i = 0; i < 24; i++) out.push({ k: hourKey(kst(Date.now() + i * 3600e3)), tp: 3 + Math.sin(i / 4) * 4, wc: i > 14 ? 61 : 2, pop: i > 14 ? 60 : 10, pr: 0 });
    return out;
  }
  function detailView() {
    const rs = regions();
    const r = rs[st.detail] || rs[0];
    const s = slot(r);
    let h = `<div class="top"><button class="back" data-act="back" aria-label="뒤로">${Icons.r.back}</button></div>
      <p class="p-title">${esc(fullName(r))}</p><p class="p-sub">${dateLine()} · 기관별 갱신 시각은 각 자료 기준</p>`;
    h += agencyFlow(r);
    if (s.status === 'err') return h + `<div class="glass errbox"><b>날씨를 불러오지 못했어요</b><span>${esc(s.err)}</span><button class="btn-gold" data-act="retry">다시 시도</button></div>`;
    if (s.status !== 'ok') return h + `<div class="glass hourly"><div class="sk" style="height:120px"></div></div><div class="glass weekly"><div class="sk" style="height:160px"></div></div>`;
    const d = s.d, c = d.cur, nk = nowK(), tmr = addDays(today(), 1) + '00';
    const hs = st.pro ? d.hours.filter(x => x.k >= nk).slice(0, 36) : sampleHours();
    h += `<div class="glass hourly locked"><h4>시간별 예보 <span class="pro-tag">PRO</span></h4>${tempChart(hs.slice(0, 24))}
      <div class="hrs num">${hs.map(x => `<div class="${x.k === tmr ? 'mid' : ''}"><span>${x.k === nk ? '지금' : x.k === tmr ? '내일' : +x.k.slice(8) + '시'}</span>${Icons.line(x.wc, 18, isNight(x.k)).svg}<b>${T(x.tp)}</b><span class="pp">${x.pop ? x.pop + '%' : ''}</span><span class="mm">${mm(x.pr, x.prLt)}</span></div>`).join('')}</div>
      ${veil('시간별·주간 상세는 PRO예요', '몇 시에 추워지고 비가 오는지<br>시간 단위로 미리 봐요.', 'PRO 2,900원 평생')}</div>`;
    const ds = st.pro ? d.days.slice(0, 7) : [[-6, 4, 0, 0], [-4, 2, 73, 60], [-2, 5, 3, 20], [0, 7, 0, 0], [2, 8, 63, 60]].map(([mn, mx, wc, pop], i) => ({ d: addDays(today(), i), mn, mx, wc, pop }));
    const lo = Math.min(...ds.map(x => x.mn)), hi = Math.max(...ds.map(x => x.mx)), sp = Math.max(1, hi - lo);
    h += `<div class="glass weekly locked"><h4>주간 예보 <span class="pro-tag">PRO</span></h4>
      ${ds.map((x, i) => `<div class="day"><span>${i === 0 ? '오늘' : DOW[dowOf(x.d)]}</span>${Icons.line(x.wc, 18).svg}<span class="pp">${x.pop ? x.pop + '%' : ''}</span><div class="bar-t"><i style="left:${(x.mn - lo) / sp * 100}%;width:${Math.max(4, (x.mx - x.mn) / sp * 100)}%"></i></div><span class="nums num"><span>${T(x.mn)}</span> ${T(x.mx)}</span></div>`).join('')}
      ${veil('주간 예보도 PRO에서 열려요', '주말 나들이, 미리 정해두세요.')}</div>`;
    // 생활 지표
    const a = st.air[locKey(r)];
    const G = ['', '좋음', '보통', '나쁨', '매우나쁨'], GC = ['', 'var(--good)', 'var(--sky)', 'var(--warm)', 'var(--bad)'];
    let airB = '<b style="color:var(--sub)">···</b><p>불러오는 중</p>';
    if (a && a.status === 'ok') {
      const g = a.d.g10 || a.d.g25;
      airB = `<b style="color:${GC[g] || 'var(--txt)'}">${G[a.d.g10] || '–'} ${a.d.pm10 ?? '–'}</b><p>초미세 ${G[a.d.g25] || '–'} ${a.d.pm25 ?? '–'} · ${esc(a.d.station)} 측정소</p>`;
    } else if (a && a.status === 'err') airB = `<b style="color:var(--sub);font-size:16px">정보 없음</b><p>${esc(a.err)}</p>`;
    const sun = Sources.sunTimes(r.lat, r.lon);
    const hm = o => o ? `${pad(o.h)}:${pad(o.m)}` : '–';
    const dayLen = sun.rise && sun.set ? (sun.set.h * 60 + sun.set.m) - (sun.rise.h * 60 + sun.rise.m) : null;
    const t = todayOf(d) || {};
    const fl = c.fl != null ? c.fl : c.tp;
    h += `<div class="locked"><div class="grid4">
      <div class="glass metric"><small>미세먼지 PM10 <span class="pro-tag">PRO</span></small>${st.pro ? airB : '<b style="color:var(--good)">좋음 28</b><p>마스크 없이 산책하기 좋아요</p>'}</div>
      <div class="glass metric"><small>체감온도 <span class="pro-tag">PRO</span></small><b>${T(fl)}</b><p>${c.tp != null && fl != null && c.tp - fl >= 2 ? '바람 때문에 더 춥게 느껴져요' : c.tp != null && fl != null && fl - c.tp >= 2 ? '습해서 더 덥게 느껴져요' : '실제 기온과 비슷해요'}</p></div>
      <div class="glass metric"><small>습도 · 바람 <span class="pro-tag">PRO</span></small><b>${c.rh != null ? Math.round(c.rh) + '%' : '–'} · ${c.ws != null ? (+c.ws).toFixed(0) + 'm/s' : '–'}</b><p>${c.rh != null && c.rh < 35 ? '건조해요' : c.rh != null && c.rh >= 80 ? '습해요' : '적당해요'}${(c.ws || 0) >= 7 ? ', 바람이 강해요' : ''}</p></div>
      <div class="glass metric"><small>일출 · 일몰 <span class="pro-tag">PRO</span></small><b class="num">${hm(sun.rise)} · ${hm(sun.set)}</b><p>${dayLen != null ? `낮 길이 ${Math.floor(dayLen / 60)}시간 ${dayLen % 60}분` : ''}</p></div>
      </div>${veil('미세먼지·체감·일출일몰은 PRO예요', '외출 전에 필요한 생활 지표를 한 번에 봐요.')}</div>`;
    // 지역 간 온도 비교
    const pts = (st.pro ? rs : [{ name: '제주', t: 8 }, { name: '부산', t: 4 }, { name: '강릉', t: -1 }, { name: '서울', t: -2 }])
      .map(x => x.t !== undefined ? x : { name: shortName(x), t: slot(x).status === 'ok' ? slot(x).d.cur.tp : null })
      .filter(x => x.t != null).sort((a, b) => b.t - a.t);
    h += `<div class="glass sun-arc locked"><h4 class="card-h">지역 간 온도 비교 그래프 <span class="pro-tag">PRO</span></h4>${barChart(pts)}${veil('어디가 제일 따뜻한지 한눈에')}</div>`;
    if (!r.gps || st.detail > 0) h += `<button class="danger" data-act="remove">${Icons.r.trash}이 지역 비교에서 빼기</button>`;
    return h;
  }
  function barChart(pts) {
    if (!pts.length) return '<div class="empty">비교할 지역을 추가해 보세요</div>';
    const W = 300, rowH = 26, H = pts.length * rowH + 4;
    const lo = Math.min(0, ...pts.map(p => p.t)), hi = Math.max(...pts.map(p => p.t)), sp = Math.max(1, hi - lo);
    const cols = ['#ff9d5c', '#f0c66d', '#6fd3ff', '#4da3ff'];
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" height="${H}" aria-hidden="true">` + pts.map((p, i) => {
      const w = 24 + (p.t - lo) / sp * (W - 120);
      const col = cols[Math.min(cols.length - 1, Math.floor(i * cols.length / pts.length))];
      return `<text x="0" y="${i * rowH + 16}" font-size="11.5" fill="#9db2d4">${esc(p.name)} ${T(p.t)}</text><rect x="86" y="${i * rowH + 6}" width="${w.toFixed(1)}" height="12" rx="6" fill="${col}"/>`;
    }).join('') + '</svg>';
  }


  // ---------- 기관 비교(무료, 핵심) ----------
  const AG = Sources.AGENCIES;
  const isSnow = c => c != null && ((c >= 71 && c <= 77) || c === 85 || c === 86);
  // 오늘 남은 시간 기준 기관별 비 판단. 확률은 원본이 주는 기상청만, 나머지는 강수량으로 판단
  function rainOf(a, d) {
    const nk = nowK(), td = today();
    const hs = d.hours.filter(h => h.k.startsWith(td) && h.k >= (a.k === 'gfs' ? hourKey(kst(Date.now() - 3 * 3600e3)) : nk));
    const t = todayOf(d) || {};
    let rainy, first, val, unit;
    if (a.k === 'kma') {
      const pop = hs.length ? Math.max(...hs.map(h => h.pop || 0)) : (t.pop || 0);
      first = hs.find(h => (h.wc != null && h.wc >= 51) || (h.pop || 0) >= 60);
      rainy = !!first; val = pop; unit = '%';
    } else {
      const tot = hs.reduce((x, h) => x + (h.pr || 0), 0);
      first = hs.find(h => (h.pr || 0) >= (a.k === 'gfs' ? 0.3 : 0.2));
      rainy = tot >= 0.5 && !!first; val = Math.round(tot * 10) / 10; unit = '㎜';
    }
    const snow = hs.some(h => isSnow(h.wc));
    const fh = first ? +first.k.slice(8) - (a.k === 'gfs' ? 3 : 0) : null; // GFS 강수는 직전 3시간 합
    const when = fh == null ? '' : fh < 0 ? '지금' : fh < 12 ? '오전' : fh < 18 ? '오후' : '밤';
    return { rainy, val, unit, first: fh, when, snow };
  }
  function consensus(r) {
    const items = [];
    for (const a of AG) {
      const s = agSlot(a.k, r);
      if (s.status !== 'ok') continue;
      items.push(Object.assign({ a, d: s.d }, rainOf(a, s.d)));
    }
    return { items, rainy: items.filter(x => x.rainy), dry: items.filter(x => !x.rainy) };
  }
  function lowRange(cs) {
    const lows = cs.items.map(x => (todayOf(x.d) || {}).mn).filter(v => v != null && !isNaN(v));
    if (lows.length < 2) return '';
    const lo = Math.min(...lows), hi = Math.max(...lows);
    return Math.round(hi) - Math.round(lo) <= 2 ? ` 기관마다 최저 ${T(lo)}~${T(hi)}로 비슷해요.` : ` 기관마다 최저가 ${T(lo)}~${T(hi)}로 갈려요. 따뜻하게 입으세요.`;
  }
  function verdict(cs) {
    const n = cs.items.length, w = cs.rainy.length;
    const kma = cs.items.find(x => x.a.k === 'kma');
    const what = cs.rainy.some(x => x.snow) ? '눈' : '비';
    const names = list => list.map(x => x.a.short).join('·');
    const earliest = cs.rainy.filter(x => x.first != null).sort((p, q) => p.first - q.first)[0];
    const at = earliest ? (earliest.first <= +nowK().slice(8) ? '지금부터' : `${ampm(earliest.first)}쯤부터`) : '';
    if (!n) return null;
    if (w === 0) return { title: '종합 판단 · 우산 안 챙겨도 돼요', text: n > 1 ? `${n}개 기관 모두 오늘 ${what} 소식이 없어요.` : `오늘 ${what} 소식이 없어요.`, yes: false };
    if (w === n) return { title: '종합 판단 · 우산 챙기세요', text: `${n > 1 ? `${n}개 기관 모두` : ''} ${at} ${what} 소식이에요.`.trim(), yes: true };
    if (kma && !kma.rainy) return { title: '종합 판단 · 작은 우산 챙기세요', text: `기상청만 보면 강수확률 ${kma.val}%지만, ${names(cs.rainy)}${w > 1 ? ' 모두' : '은(는)'} ${at} ${what}를 보고 있어요. 접이식 우산 하나면 충분해요.`, yes: true };
    return { title: '종합 판단 · 작은 우산이면 충분해요', text: `${names(cs.rainy)}만 ${what}를 예보하고 ${names(cs.dry)}은(는) ${what} 소식이 없어요. 의견이 갈리는 날이라 접이식 우산이 든든해요.`, yes: true };
  }
  function umbrellaAll(d, cs) {
    const v = verdict(cs);
    if (!v || cs.items.length < 2) return umbrella(d);
    return { title: v.title.replace('종합 판단 · ', ''), text: v.text };
  }
  function issuedOf(a, d) {
    if (!d) return '';
    if (a.k === 'kma') return d.base ? ampm(+d.base.time.slice(0, 2)) + ' 발표' : '';
    const t = kst(d.updated);
    const day = dayKey(t) === today() ? '' : `${t.m}.${t.d} `;
    return a.k === 'gfs' ? `${day}${ampm(t.h)} 모델` : `${day}${ampm(t.h)} ${pad(t.mi)}분 갱신`;
  }
  function agencyCard(r, cs) {
    const rows = AG.map(a => ({ a, s: agSlot(a.k, r) })).filter(x => !(x.a.k === 'gfs' && (x.s.status === 'na' || x.s.status === 'err')));
    let h = `<button class="glass agency" data-act="detail" data-i="0"><div class="agency-head"><b>나라별 기상청 비교</b><span class="free-tag">무료</span><span>기관별 흐름 ›</span></div>
      <p class="agency-sub">같은 지역을 기관마다 어떻게 보는지 나란히 놓았어요.</p>
      <div class="a-head"><span>기관</span><span>현재</span><span>최고</span><span>최저</span><span>강수</span></div>`;
    for (const { a, s } of rows) {
      const nm = `<div class="a-name"><i class="dot" style="background:${a.color}"></i><div><b>${a.n}</b><small>${a.en}</small></div></div>`;
      if (s.status !== 'ok') { h += `<div class="a-row">${nm}<span class="a-miss">${s.status === 'err' ? '자료 없음' : '불러오는 중…'}</span></div>`; continue; }
      const t = todayOf(s.d) || {}, rr = rainOf(a, s.d);
      const pill = rr.unit === '%' ? `${rr.val}%` : (rr.val >= 0.1 ? `${rr.val >= 10 ? Math.round(rr.val) : rr.val}㎜` : '0㎜');
      const cls = rr.rainy || (rr.unit === '%' ? rr.val >= 60 : rr.val >= 1) ? 'high' : (rr.unit === '%' ? rr.val < 30 : rr.val < 0.1) ? 'low' : '';
      h += `<div class="a-row">${nm}<span class="a-num">${T(s.d.cur.tp)}</span><span class="a-num dim">${T(t.mx)}${t.partial ? '*' : ''}</span><span class="a-num dim">${T(t.mn)}${t.partial ? '*' : ''}</span><span class="a-rain"><span class="rain-pill ${cls}">${pill}</span></span></div>`;
    }
    const n = cs.items.length;
    if (n >= 2) {
      const dots = cs.rainy.concat(cs.dry).map(x => `<i class="dot" style="background:${x.a.color};${x.rainy ? '' : 'opacity:.4'}"></i>`).join('');
      const what = cs.rainy.some(x => x.snow) ? '눈' : '비';
      const txt = !cs.rainy.length ? `${n}곳 모두 ${what} 소식 없음` : !cs.dry.length ? `${n}곳 모두 ${what} 쪽` : `${what} 쪽 ${cs.rainy.length}곳 · 맑음·흐림 쪽 ${cs.dry.length}곳 — 의견이 갈리는 날이에요`;
      h += `<div class="consensus"><span class="dots">${dots}</span>${txt}</div>`;
      const v = verdict(cs);
      if (v) h += `<div class="verdict"><b>${v.title}</b><p>${esc(v.text)}</p></div>`;
    }
    const iss = rows.filter(x => x.s.status === 'ok').map(x => `${x.a.short} ${issuedOf(x.a, x.s.d)}`).join(' · ');
    h += `<p class="source-line">강수: 기상청은 강수확률, 노르웨이·미국은 오늘 남은 예상 강수량이에요. ${rows.some(x => x.s.status === 'ok' && (todayOf(x.s.d) || {}).partial) ? '* 지금 이후 예보만으로 낸 값이에요. ' : ''}<br>자료: 한국 기상청(KMA) · 노르웨이 기상청(MET Norway, 유럽 ECMWF 기반) · 미국 해양대기청(NOAA GFS). ${iss ? iss + '. ' : ''}기관마다 발표·갱신 시각이 달라 차이가 날 수 있어요.</p></button>`;
    return h;
  }
  const rainTxt = d => d ? (d.pop != null ? d.pop + '%' + (mm(d.pr) ? `<small class="tmm">${mm(d.pr)}</small>` : '') : (d.pr != null ? (mm(d.pr) || '0㎜') : '–')) : '–';
  const isRainDay = d => d && (d.pop != null ? d.pop >= 50 : (d.pr || 0) >= 1);
  function agencyFlow(r) {
    let h = `<div class="glass chart-card"><h4 class="card-h">나라별 기관 흐름 <span class="free-tag">무료</span></h4>
      <div class="seg2">${[['today', '오늘'], ['tomorrow', '내일'], ['week', '주간']].map(([k, n]) => `<button class="${st.agView === k ? 'on' : ''}" data-act="agv" data-v="${k}">${n}</button>`).join('')}</div>`;
    const ent = AG.map(a => ({ a, s: agSlot(a.k, r) })).filter(x => !(x.a.k === 'gfs' && (x.s.status === 'na' || x.s.status === 'err')));
    const ok = ent.filter(e => e.s.status === 'ok');
    if (!ok.length) return h + (ent.some(e => e.s.status === 'loading' || e.s.status === 'idle') ? '<div class="sk" style="height:140px"></div></div>' : `<div class="errbox"><b>예보를 불러오지 못했어요</b><button class="btn-gold" data-act="agretry">다시 시도</button></div></div>`);
    if (st.agView === 'week') return h + agencyWeek(ent) + agLegend(ok.map(e => e.a)) + '</div>';
    const di = st.agView === 'today' ? 0 : 1, dk = addDays(today(), di);
    const rows = ent.map(({ a, s }) => ({ a, s, d: s.status === 'ok' ? s.d.days.find(z => z.d === dk) : null }));
    h += `<table class="num agt"><tr><th></th><th></th>${di ? '' : '<th>현재</th>'}<th>최고</th><th>최저</th><th>강수</th></tr>`;
    h += rows.map(({ a, s, d }) => s.status === 'ok' && d
      ? `<tr><td><span class="agn"><i style="background:${a.color}"></i>${a.short}</span></td><td class="ic">${Icons.line(d.wc, 20).svg}</td>${di ? '' : `<td>${T(s.d.cur.tp)}</td>`}<td>${T(d.mx)}${d.partial ? '*' : ''}</td><td class="lo">${T(d.mn)}${d.partial ? '*' : ''}</td><td class="rain">${rainTxt(d)}</td></tr>`
      : `<tr><td><span class="agn"><i style="background:${a.color}"></i>${a.short}</span></td><td colspan="${di ? 4 : 5}" style="text-align:right;color:var(--sub)">${s.status === 'ok' ? '자료 없음' : s.status === 'err' ? '자료 없음' : '불러오는 중…'}</td></tr>`).join('');
    h += '</table>';
    // 시간별 기온 흐름(기관 색 선)
    const t = kst(); const startH = di === 0 ? t.h : 0, n = 24 - startH;
    if (n >= 3) {
      const series = ok.map(({ a, s }) => ({ color: a.color, pts: Array.from({ length: n }, (_, i) => { const k = dk + pad(startH + i); const hh = s.d.hours.find(z => z.k === k); return [i, hh ? hh.tp : null]; }).filter(p => p[1] != null || a.k !== 'gfs') }));
      // GFS 는 3시간 간격이라 빈 칸을 이어 그리도록 null 을 뺀다
      const xs = Array.from({ length: n }, (_, i) => ((startH + i) % 3 === 0 ? (startH + i) + '시' : ''));
      h += `<h4 class="card-h" style="margin-top:14px">기관별 기온 흐름</h4>${lineChart(series, xs, n, 150)}${agLegend(ok.map(e => e.a))}`;
      const rr = ok.map(({ a, s }) => {
        const step = a.k === 'gfs' ? 3 : 1;
        const hs = s.d.hours.filter(z => z.k.startsWith(dk) && +z.k.slice(8) >= startH);
        const w = hs.filter(z => (z.pop != null ? z.pop >= 50 : (z.pr || 0) >= (a.k === 'gfs' ? 0.3 : 0.2)) || (z.wc != null && z.wc >= 51));
        const tot = hs.reduce((x, z) => x + (z.pr || 0), 0);
        const from = w.length ? Math.max(0, +w[0].k.slice(8) - (step === 3 ? 3 : 0)) : 0, to = w.length ? +w[w.length - 1].k.slice(8) + (step === 3 ? 0 : 1) : 0;
        const weak = a.k !== 'kma' && tot < 0.5; // 홈 종합 판단과 같은 기준(0.5㎜ 미만은 비 소식 없음으로 셈)
        return `<div class="row" style="padding:11px 2px"><div class="tx"><b style="font-size:14px"><span class="agn"><i style="background:${a.color}"></i>${a.short}</span></b></div><div class="end" style="color:${weak ? 'var(--sub)' : 'var(--txt)'};font-weight:700;font-size:13.5px">${w.length ? (weak ? `${from}시~${to}시 약한 비 가능 · ${mm(tot) || '0.1㎜ 미만'}` : `${from}시~${to}시 ${w.some(z => isSnow(z.wc)) ? '눈' : '비'}${mm(tot) ? ' · 약 ' + mm(tot) : ''}`) : '비 소식 없음'}</div></div>`;
      }).join('');
      h += `<h4 class="card-h" style="margin:14px 0 2px">비 오는 시간 비교</h4>${rr}`;
    }
    return h + `<p class="source-line">노르웨이 MET은 한국에서 유럽 ECMWF 고해상도 모델 기반이에요. 미국 GFS는 3시간 간격 모델 자료예요. 강수확률은 원본에서 제공하는 기상청만 표시해요.</p></div>`;
  }
  function agencyWeek(ent) {
    const ok = ent.filter(e => e.s.status === 'ok');
    const dks = Array.from({ length: 7 }, (_, i) => addDays(today(), i));
    const ser = [];
    ok.forEach(({ a, s }) => {
      const f = fld => dks.map((dk, i) => { const d = s.d.days.find(z => z.d === dk); return [i, d ? d[fld] : null]; });
      ser.push({ color: a.color, pts: f('mx') }, { color: a.color, pts: f('mn'), dash: true, w: 1.8 });
    });
    let h = `<h4 class="card-h">주간 기온 비교 <small style="color:var(--sub);font-weight:600">실선 최고 · 점선 최저</small></h4>${lineChart(ser, dks.map((d, i) => i ? DOW[dowOf(d)] : '오늘'), 7, 170)}`;
    h += `<div style="overflow-x:auto"><table class="num wk7"><tr><th></th>${dks.map((d, i) => `<th>${i ? DOW[dowOf(d)] : '오늘'}</th>`).join('')}</tr>`;
    h += ent.map(({ a, s }) => `<tr><td><span class="agn"><i style="background:${a.color}"></i>${a.short}</span></td>${dks.map(dk => { const d = s.status === 'ok' && s.d.days.find(z => z.d === dk); return `<td>${d ? `${Icons.line(d.wc, 16).svg}<b>${T(d.mx)}</b><span>${T(d.mn)}</span>` : '–'}</td>`; }).join('')}</tr>`).join('');
    const agree = dks.map(dk => ok.filter(({ s }) => isRainDay(s.d.days.find(z => z.d === dk))).length);
    h += `<tr><td style="color:var(--sub);font-size:11.5px">비 예보</td>${agree.map(n => `<td style="color:${n ? 'var(--rain)' : 'var(--sub)'};font-weight:800">${n}/${ok.length}</td>`).join('')}</tr></table></div>`;
    return h;
  }
  function agLegend(list) { return `<div class="legend">${(list || AG).map(a => `<span><i style="background:${a.color}"></i>${a.short}</span>`).join('')}</div>`; }
  function lineChart(series, xs, n, H) {
    const W = 330, L = 26, R = 8, Tp = 10, B = 22;
    const vals = series.flatMap(s => s.pts.map(p => p[1])).filter(v => v != null);
    if (!vals.length) return '<div class="empty">비교할 자료가 없어요</div>';
    const lo = Math.floor(Math.min(...vals)) - 1, hi = Math.ceil(Math.max(...vals)) + 1;
    const step = hi - lo > 16 ? 10 : 5;
    const x = i => L + i * (W - L - R) / Math.max(1, n - 1), y = v => Tp + (hi - v) / Math.max(1, hi - lo) * (H - Tp - B);
    let g = '';
    for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="rgba(255,255,255,.08)"/><text x="${L - 5}" y="${y(v) + 4}" font-size="10" text-anchor="end" fill="#9db2d4">${T(v)}</text>`;
    xs.forEach((lab, i) => { if (lab) g += `<text x="${x(i)}" y="${H - 6}" font-size="10.5" text-anchor="middle" fill="#9db2d4">${lab}</text>`; });
    for (const s of series) {
      const segs = []; let cur = [];
      s.pts.forEach(([i, v]) => { if (v == null) { if (cur.length) segs.push(cur); cur = []; } else cur.push(x(i).toFixed(1) + ',' + y(v).toFixed(1)); });
      if (cur.length) segs.push(cur);
      segs.forEach(sg => g += `<polyline fill="none" stroke="${s.color}" stroke-width="${s.w || 2.4}" stroke-linejoin="round" stroke-linecap="round" ${s.dash ? 'stroke-dasharray="4 4"' : ''} points="${sg.join(' ')}"/>`);
    }
    return `<svg viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-label="기온 비교 그래프">${g}</svg>`;
  }

  // ---------- 화면: 알림 ----------
  function alertsView() {
    const rs = regions();
    let pv = { title: '당분간 비·눈 소식이 없어요', text: '비교 중인 지역에 비나 눈이 오기 시작하면 1시간 전에 알려드려요.' };
    for (const r of rs) {
      const s = slot(r); if (s.status !== 'ok') continue;
      const nk = nowK();
      const cur = s.d.hours.find(h => h.k >= nk);
      const nx = s.d.hours.find(h => h.k > nk && h.wc != null && h.wc >= 51);
      if (nx) {
        const snow = (nx.wc >= 71 && nx.wc <= 77) || nx.wc === 85 || nx.wc === 86;
        const day = nx.k.slice(0, 8) === today() ? '오늘' : nx.k.slice(0, 8) === addDays(today(), 1) ? '내일' : DOW[dowOf(nx.k.slice(0, 8))] + '요일';
        const hh = +nx.k.slice(8);
        const now = cur && cur.wc >= 51 && cur.k === nk;
        pv = { title: now ? `지금 ${shortName(r)}에 ${snow ? '눈' : '비'}가 와요` : `${day} ${ampm(hh).slice(0, 2)}, ${snow ? '눈' : '비'} 소식`, text: now ? `강수 확률 ${cur.pop || 0}%예요. 우산을 챙기세요.` : `${day} ${ampm(hh)}쯤 ${shortName(r)}에 ${snow ? '눈' : '비'}가 시작돼요.${snow && hh >= 5 && hh <= 9 ? ' 출근길이 미끄러울 수 있어요.' : ''}` };
        break;
      }
    }
    const tg = k => `<span class="tgl ${st.pro && st.alerts[k] ? 'on' : ''}"></span>`;
    let h = `<p class="p-title">날씨 알림</p><p class="p-sub">놓치면 곤란한 날씨만 골라서 알려드려요.</p>
      <div class="glass preview"><b>${esc(pv.title)}</b><p>${esc(pv.text)}</p>${st.pro ? '' : '<p style="color:var(--gold);font-size:12.5px;font-weight:800;margin-top:10px">PRO 알림 미리보기예요</p>'}</div>
      <p class="sect">PRO 알림</p><div class="glass">
      <button class="row" data-act="al" data-k="rain"><div class="ic" style="background:rgba(77,163,255,.18)">${Icons.r.rainBell}</div><div class="tx"><b>비/눈 시작 알림<span class="pro-tag">PRO</span></b><small>비교 중인 지역에 비나 눈이 시작되기 1시간 전에 알려요</small></div><div class="end">${tg('rain')}</div></button>
      <button class="row" data-act="al" data-k="commute"><div class="ic" style="background:rgba(240,198,109,.18)">${Icons.r.clock}</div><div class="tx"><b>출근길 날씨 알림<span class="pro-tag">PRO</span></b><small>평일 오전 7시, 옷차림과 우산 여부를 한 줄로</small></div><div class="end">${tg('commute')}</div></button>
      <button class="row" data-act="al" data-k="heatcold"><div class="ic" style="background:rgba(111,211,255,.16)">${Icons.r.thermo}</div><div class="tx"><b>한파·폭염 알림<span class="pro-tag">PRO</span></b><small>기온이 크게 떨어지거나 오르는 날 전날 저녁에</small></div><div class="end">${tg('heatcold')}</div></button>
      </div><p class="sect">알림 받을 지역</p><div class="glass">`;
    h += rs.map(r => {
      const off = st.alerts.off[locKey(r)];
      const desc = !st.pro ? 'PRO에서 켤 수 있어요' : off ? '알림 꺼짐 · 눌러서 켜기' : [st.alerts.rain ? '비/눈' : '', st.alerts.commute ? '출근길' : ''].filter(Boolean).join(' · ') + (st.alerts.rain || st.alerts.commute ? ' 알림 켜짐' : '알림 꺼짐');
      return `<button class="row" data-act="alreg" data-k="${locKey(r)}"><div class="tx"><b>${esc(fullName(r))}</b><small>${desc}</small></div><div class="end">${st.pro ? `<span class="tgl ${off ? '' : 'on'}"></span>` : Icons.r.chev}</div></button>`;
    }).join('') + `</div>`;
    const b = rs[0], bs = slot(b);
    const wl = rs.slice(1, 3).map(r => { const s = slot(r); return `${esc(shortName(r))} ${s.status === 'ok' ? T(s.d.cur.tp) : '–'}`; }).join(' · ');
    h += `<p class="sect">위젯 <span class="pro-tag">PRO</span></p><div class="glass" style="padding:16px"><div style="display:flex;gap:12px;align-items:center">
      <div class="wprev"><small>${esc(shortName(b))} · ${bs.status === 'ok' ? wcText(bs.d.cur.wc) : '–'}</small><div class="num">${bs.status === 'ok' ? T(bs.d.cur.tp) : '–'}</div><small>${wl || '비교 지역을 추가해 보세요'}</small></div>
      <div style="flex:1"><b style="font-size:14.5px">홈 화면 위젯</b><p style="margin:5px 0 0;color:var(--sub);font-size:12.5px;line-height:1.55">비교 지역을 위젯에 나란히. 앱을 열지 않아도 한눈에 봐요.${st.pro ? '<br>홈 화면을 길게 눌러 위젯에서 "오늘날씨 비교"를 추가하세요.' : ''}</p></div></div></div>`;
    h += st.pro ? `<p class="lock-note">PRO 이용 중 · 알림과 위젯이 모두 열려 있어요.</p>` : `<button class="cta" style="margin-top:14px" data-act="pro">PRO로 알림·위젯 열기 · 2,900원</button>`;
    return h;
  }

  // ---------- 화면: 설정 ----------
  function proCard() {
    return `<div class="pro-card"><span class="badge">PRO 평생 이용권</span>
      <div class="price">2,900원 <span>한 번만 결제 · 평생</span></div>
      <ul><li>${Icons.r.check}지역 무제한 비교 (무료는 2개)</li><li>${Icons.r.check}시간별·주간 상세, 미세먼지·체감·일출일몰</li><li>${Icons.r.check}비/눈 시작 알림, 출근길 날씨 알림</li><li>${Icons.r.check}홈 화면 기관 비교 위젯, 광고 제거</li></ul>
      ${st.pro ? '<button class="cta" disabled>PRO 이용 중</button>' : '<button class="cta" data-act="buy">PRO 평생 이용권 구매</button>'}</div>`;
  }
  function vsTable() {
    return `<div class="glass vs"><table>
      <tr><th></th><th class="free-col">무료</th><th class="pro-col">PRO</th></tr>
      <tr><td>나라별 기관 비교</td><td style="color:var(--good);font-weight:900">3곳 전부</td><td class="pro-col">3곳 전부</td></tr>
      <tr><td>지역 비교</td><td class="free-col">2개</td><td class="pro-col">무제한</td></tr>
      <tr><td>옷차림·우산 안내</td><td>○</td><td class="pro-col">○</td></tr>
      <tr><td>시간별·주간 상세</td><td class="free-col">—</td><td class="pro-col">○</td></tr>
      <tr><td>비/눈·출근길 알림</td><td class="free-col">—</td><td class="pro-col">○</td></tr>
      <tr><td>위젯</td><td class="free-col">—</td><td class="pro-col">○</td></tr>
      <tr><td>광고</td><td class="free-col">배너 표시</td><td class="pro-col">없음</td></tr></table></div>`;
  }
  function settingsView() {
    const gp = st.gpsPlace;
    return `<p class="p-title">설정</p><p class="p-sub">${st.pro ? 'PRO 이용 중이에요. 광고 없이 전부 열려 있어요.' : '지금은 무료로 쓰고 있어요. 기관 비교는 전부 열려 있어요.'}</p>
      ${proCard()}${vsTable()}
      <div class="glass">
        <button class="row" data-act="gps"><div class="tx"><b>현재 위치를 기준 지역으로</b><small>${st.gpsOn ? (gp ? '위치 권한 사용 · 지금 ' + esc(fullName(gp)) : '위치 확인 중') : '꺼짐 · 저장한 첫 지역을 기준으로 비교해요'}</small></div><div class="end"><span class="tgl ${st.gpsOn ? 'on' : ''}"></span></div></button>
        <button class="row" data-act="unit"><div class="tx"><b>온도 단위</b><small>${st.unit === 'F' ? '화씨 °F' : '섭씨 °C'}</small></div><div class="end">${Icons.r.chev}</div></button>
        <button class="row" data-act="restore"><div class="tx"><b>구매 복원</b><small>기기를 바꿨다면 여기서 되살려요</small></div><div class="end">${Icons.r.chev}</div></button>
        <button class="row" data-act="mail"><div class="tx"><b>문의하기</b><small style="user-select:text;-webkit-user-select:text">happyfamily1984.3@gmail.com</small></div><div class="end">${Icons.r.chev}</div></button>
        <button class="row" data-act="about"><div class="tx"><b>자료 출처 · 개인정보</b><small>기상청 · MET Norway · NOAA · 에어코리아 · 개인정보처리방침</small></div><div class="end">${Icons.r.chev}</div></button>
      </div>
      <p class="lock-note">날씨 자료: 한국 기상청(KMA) · 노르웨이 기상청(MET Norway, 유럽 ECMWF 기반, CC BY 4.0) · 미국 해양대기청(NOAA GFS, 공공 도메인). 특보·재난 안내는 기상청 공식 발표를 확인하세요.</p>
      <p class="lock-note" style="margin-top:2px">버전 ${esc(N && N.appVersion ? N.appVersion() : '2.0.0')}</p>`;
  }

  // ---------- 시트·대화상자 ----------
  function proSheet() {
    st.overlay = { kind: 'sheet', html: `<h4>PRO 평생 이용권<button data-act="close" aria-label="닫기">${Icons.r.x}</button></h4>${proCard()}${vsTable()}<button class="ghost" data-act="restore">구매 복원</button>` };
    renderOverlay();
  }
  function addSheet() {
    const h = `<h4>지역 추가<button data-act="close" aria-label="닫기">${Icons.r.x}</button></h4>
      <label class="search">${Icons.r.search}<input id="q" type="search" placeholder="동·읍·면 또는 시·군·구 이름" value="${esc(st.query)}" autocomplete="off" enterkeyhint="search"></label>
      <div id="results">${resultsHtml()}</div>`;
    st.overlay = { kind: 'sheet', html: h, add: true }; renderOverlay();
    setTimeout(() => { const q = $('#q'); if (q) q.focus(); }, 200);
  }
  function resultsHtml() {
    if (st.searching) return '<div class="sk" style="height:44px;margin:8px 0"></div>';
    if (!st.results) return `<div class="empty">예: 해운대, 분당구, 제주시 연동</div>`;
    if (!st.results.length) return `<div class="empty">'${esc(st.query)}' 검색 결과가 없어요. 동 이름이나 시·군·구로 검색해 보세요.</div>`;
    return st.results.map((r, i) => {
      const has = allRegions().some(s => dist(s.lat, s.lon, r.lat, r.lon) < 0.5);
      return `<div class="res"><div class="n">${esc(r.name)}${r.sub ? ' ' + esc(r.sub) : ''}<small>기상청 격자 ${Sources.toGrid(r.lat, r.lon).nx}, ${Sources.toGrid(r.lat, r.lon).ny}</small></div><button class="btn-soft" data-act="addres" data-i="${i}" ${has ? 'disabled' : ''}>${has ? '추가됨' : '추가'}</button></div>`;
    }).join('');
  }
  async function doSearch(q) {
    st.searching = true; const el = $('#results'); if (el) el.innerHTML = resultsHtml();
    let items = [];
    try {
      if (N) {
        const r = await U.nativeCall('geocode', q);
        if (r.ok && r.data) items = r.data.items.filter(a => !a.country || a.country === 'KR').map(a => Object.assign(addrName(a), { lat: a.lat, lon: a.lon }));
      } else items = [{ name: '부산 해운대구', sub: '우동', lat: 35.1631, lon: 129.1636 }, { name: '제주 제주시', sub: '연동', lat: 33.489, lon: 126.4983 }];
    } catch (e) { }
    const out = [];
    items.forEach(it => { if (!out.some(o => dist(o.lat, o.lon, it.lat, it.lon) < 0.3)) out.push(it); });
    if (st.query.trim() !== q) return;
    st.searching = false; st.results = out.slice(0, 8);
    const el2 = $('#results'); if (el2) el2.innerHTML = resultsHtml();
  }
  function aboutSheet() {
    st.overlay = { kind: 'sheet', html: `<h4>자료 출처 · 개인정보<button data-act="close" aria-label="닫기">${Icons.r.x}</button></h4>
      <div class="glass" style="padding:4px 0">
      <div class="row"><div class="tx"><b>기상청</b><small>단기예보·초단기실황·중기예보 조회서비스(공공데이터포털). 공공누리 제1유형에 따라 출처를 표시합니다.</small></div></div>
      <div class="row"><div class="tx"><b>노르웨이 기상청 MET Norway</b><small>Data from MET Norway (api.met.no), CC BY 4.0. 한국 지역은 유럽중기예보센터(ECMWF) 고해상도 모델 기반 예보예요. 앱 서버가 MET 이용 조건에 맞춰 받아 전달해요.</small></div></div>
      <div class="row"><div class="tx"><b>미국 해양대기청 NOAA</b><small>NOAA NCEP GFS 0.25° 전 지구 모델(공공 도메인). 앱 서버가 6시간마다 한국 영역만 받아 3시간 간격 자료로 만들어요. 자료가 없으면 미국 행을 숨겨요.</small></div></div>
      <div class="row"><div class="tx"><b>에어코리아(한국환경공단)</b><small>대기오염정보·측정소정보 조회서비스. 측정값은 실시간 관측 자료로 확정 전 값일 수 있어요.</small></div></div>
      <div class="row"><div class="tx"><b>위치정보</b><small>현재 위치는 날씨 조회에만 쓰며 운영자 서버에 저장하지 않아요. 날씨·미세먼지를 받기 위해 좌표가 공공데이터포털(기상청·에어코리아)과 앱 서버(노르웨이·미국 예보 조회)로 전송돼요. 앱 서버는 좌표를 저장하지 않아요.</small></div></div>
      <div class="row"><div class="tx"><b>광고</b><small>무료 버전은 Google AdMob 배너 광고를 보여주며, 광고 제공을 위해 광고 ID 등 기기 정보가 Google에 전송될 수 있어요. PRO는 광고가 없어요.</small></div></div>
      <button class="row" data-act="url" data-u="https://happyfamily1984.github.io/today-weather/play-release/privacy.html"><div class="tx"><b>개인정보처리방침</b><small>웹에서 열기</small></div><div class="end">${Icons.r.chev}</div></button>
      <div class="row"><div class="tx"><b>폰트</b><small>Pretendard (SIL Open Font License 1.1)</small></div></div>
      </div>` };
    renderOverlay();
  }
  function showDialog(title, msg, buttons) { st.overlay = { kind: 'dialog', title, msg, buttons }; renderOverlay(); }
  function closeOverlay() { st.overlay = null; st.query = ''; st.results = null; st.searching = false; renderOverlay(); }
  function showLocDenied(permanent) {
    showDialog('위치 권한이 필요해요', permanent ? '현재 위치 날씨를 보려면 설정에서 위치 권한을 허용해 주세요. 허용하지 않아도 지역을 추가해서 볼 수 있어요.' : '위치 권한을 허용하지 않아 기본 지역 날씨를 보여드려요.',
      permanent ? [['나중에', 'close', 'no'], ['설정 열기', 'settings', 'yes']] : [['확인', 'close', 'yes']]);
  }
  function renderOverlay() {
    const o = $('#overlay');
    if (N && N.setOverlayOpen) { try { N.setOverlayOpen(!!st.overlay); } catch (e) { } }
    if (!st.overlay) { o.hidden = true; o.innerHTML = ''; return; }
    o.hidden = false;
    if (st.overlay.kind === 'dialog') {
      o.className = 'center';
      o.innerHTML = `<div class="dialog" role="dialog"><h4>${esc(st.overlay.title)}</h4><p>${esc(st.overlay.msg)}</p><div class="act">${st.overlay.buttons.map(([t, a, c]) => `<button class="${c}" data-act="${a}">${t}</button>`).join('')}</div></div>`;
    } else { o.className = ''; o.innerHTML = `<div class="sheet" role="dialog">${st.overlay.html}</div>`; }
  }
  let toastT;
  function toast(msg) { const t = $('#toast'); t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => t.hidden = true, 2300); }

  // ---------- 렌더 ----------
  let lastView = null;
  function render() {
    const view = st.detail != null ? 'detail' : st.tab;
    const m = $('#main');
    const sc = m.scrollTop;
    const hrsEl = m.querySelector('.hrs'); const hs = hrsEl ? hrsEl.scrollLeft : 0;
    m.innerHTML = view === 'detail' ? detailView() : view === 'alerts' ? alertsView() : view === 'settings' ? settingsView() : homeView();
    if (lastView === view) { m.scrollTop = sc; const he = m.querySelector('.hrs'); if (he) he.scrollLeft = hs; } else m.scrollTop = 0;
    lastView = view;
    $('#tabbar').innerHTML = [['home', '비교', Icons.tab.cmp], ['alerts', '알림', Icons.tab.bell], ['settings', '설정', Icons.tab.gear]]
      .map(([k, n, ic]) => `<button class="${st.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${ic}${n}</button>`).join('');
    const band = $('#adband');
    band.hidden = st.pro || !st.adVisible;
    document.documentElement.style.setProperty('--ad-h', band.hidden ? '0px' : '50px');
  }
  function goTab(t) {
    st.tab = t; st.detail = null; render();
  }

  // ---------- 네이티브 연동 ----------
  function syncNative() {
    if (!N) return;
    const rs = regions();
    try {
      if (N.setWidgetPlace && rs[0]) N.setWidgetPlace(JSON.stringify({ lat: rs[0].lat, lon: rs[0].lon, name: rs[0].name, sub: rs[0].sub || '', gps: !!rs[0].gps }));
      if (N.setRegions) N.setRegions(JSON.stringify(rs.map(r => ({ name: shortName(r), full: fullName(r), lat: r.lat, lon: r.lon, key: locKey(r) }))));
      if (N.setAlertConfig) N.setAlertConfig(JSON.stringify({ rain: !!st.alerts.rain, commute: !!st.alerts.commute, heatcold: !!st.alerts.heatcold, off: st.alerts.off }));
    } catch (e) { }
  }
  function setPro(v, why) {
    const was = st.pro; st.pro = !!v;
    if (st.pro && !was) {
      closeOverlay();
      toast(why === 'restore' ? 'PRO를 복원했어요' : 'PRO가 열렸어요. 고마워요!');
      loadAll(false);
    } else if (why === 'restore' && !st.pro) toast('복원할 구매 내역이 없어요');
    render(); syncNative();
  }
  async function ensureNotif() {
    if (!N || !N.requestNotifications) return true;
    const r = await U.nativeCall('requestNotifications');
    if (!r.ok) { toast('알림 권한을 허용해야 받을 수 있어요'); return false; }
    return true;
  }

  // ---------- 이벤트 ----------
  document.addEventListener('click', async e => {
    const el = e.target.closest('[data-act]'); if (!el) return;
    const a = el.dataset.act;
    if (a === 'tab') goTab(el.dataset.t);
    else if (a === 'detail') {
      const i = +el.dataset.i; const r = regions()[i];
      if (slot(r).status === 'err') { load(r, true); return; }
      st.detail = i; render(); loadForeign(r, false); if (st.pro) loadAir(r);
    } else if (a === 'back') { st.detail = null; render(); }
    else if (a === 'agv') { st.agView = el.dataset.v; render(); }
    else if (a === 'agretry') { const r = regions()[st.detail || 0]; if (r) { load(r, true); loadForeign(r, true); } }
    else if (a === 'retry') { const r = regions()[st.detail || 0]; if (r) load(r, true); }
    else if (a === 'refresh') { toast('새로 불러오는 중'); refresh(true); }
    else if (a === 'pro') proSheet();
    else if (a === 'buy') { if (N && N.buyPro) N.buyPro(); else { store.set('proPreview', true); setPro(true); } }
    else if (a === 'restore') { if (N && N.restorePurchases) { toast('구매 내역을 확인하는 중'); N.restorePurchases(); } else toast('복원할 구매 내역이 없어요'); }
    else if (a === 'add') addSheet();
    else if (a === 'addres') {
      const r = st.results && st.results[+el.dataset.i]; if (!r) return;
      if (!st.pro && allRegions().length >= FREE_LIMIT) { proSheet(); return; }
      st.saved.push({ name: r.name, sub: r.sub || '', lat: r.lat, lon: r.lon }); store.set('saved', st.saved);
      closeOverlay(); toast(`${r.name}${r.sub ? ' ' + r.sub : ''}을(를) 비교에 추가했어요`); render(); loadAll(false);
    } else if (a === 'remove') {
      const r = regions()[st.detail];
      if (r && r.gps) { st.gpsOn = false; store.set('gpsOn', false); }
      else if (r) { st.saved = st.saved.filter(s => locKey(s) !== locKey(r)); store.set('saved', st.saved); }
      st.detail = null; toast('비교에서 뺐어요'); render(); loadAll(false);
    } else if (a === 'al') {
      if (!st.pro) { proSheet(); return; }
      const k = el.dataset.k;
      if (!st.alerts[k] && !(await ensureNotif())) return;
      st.alerts[k] = !st.alerts[k]; store.set('alerts', st.alerts); render(); syncNative();
    } else if (a === 'alreg') {
      if (!st.pro) { proSheet(); return; }
      const k = el.dataset.k; st.alerts.off[k] = !st.alerts.off[k]; store.set('alerts', st.alerts); render(); syncNative();
    } else if (a === 'gps') {
      if (st.gpsOn) { st.gpsOn = false; store.set('gpsOn', false); render(); loadAll(false); }
      else { st.gpsOn = true; store.set('gpsOn', true); render(); const ok = await locate(true); if (!ok) { st.gpsOn = false; store.set('gpsOn', false); } render(); loadAll(false); }
    } else if (a === 'unit') { st.unit = st.unit === 'C' ? 'F' : 'C'; store.set('unit', st.unit); render(); }
    else if (a === 'mail') { if (N && N.sendMail) N.sendMail('happyfamily1984.3@gmail.com', '[오늘날씨 비교] 문의'); else toast('happyfamily1984.3@gmail.com'); }
    else if (a === 'about') aboutSheet();
    else if (a === 'url') { if (N) N.openUrl(el.dataset.u); }
    else if (a === 'close') closeOverlay();
    else if (a === 'settings') { closeOverlay(); if (N) N.openAppSettings(); }
    else if (a === 'exit') { if (N) N.exitApp(); }
  });
  $('#overlay').addEventListener('click', e => { if (e.target.id === 'overlay') closeOverlay(); });
  let qT;
  document.addEventListener('input', e => {
    if (e.target.id !== 'q') return;
    st.query = e.target.value; clearTimeout(qT);
    const q = st.query.trim();
    if (q.length < 2) { st.results = null; st.searching = false; const el = $('#results'); if (el) el.innerHTML = resultsHtml(); return; }
    qT = setTimeout(() => doSearch(q), 450);
  });
  document.addEventListener('keydown', e => { if (e.target.id === 'q' && e.key === 'Enter') { clearTimeout(qT); const q = st.query.trim(); if (q) doSearch(q); e.target.blur(); } });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadAll(false); });

  // ---------- 뒤로가기 ----------
  function onBack() {
    if (st.overlay) { closeOverlay(); return; }
    if (st.detail != null) { st.detail = null; render(); return; }
    if (st.tab !== 'home') { goTab('home'); return; }
    showDialog('앱 종료', '앱을 종료하겠습니까?', [['아니오', 'close', 'no'], ['예', 'exit', 'yes']]);
  }

  window.App = {
    nativeCb: U.nativeCb, onBack,
    setInsets(t, b, ime) {
      const r = document.documentElement.style;
      r.setProperty('--inset-top', t + 'px'); r.setProperty('--inset-bottom', b + 'px');
      // 키보드가 올라오면 시트를 키보드 위로 올리고, 입력칸이 보이게 스크롤
      const k = ime > 0 ? ime : 0;
      r.setProperty('--ime', k + 'px');
      document.body.classList.toggle('kb', k > 0);
      if (k > 0) setTimeout(() => { const a = document.activeElement; if (a && a.closest && a.closest('#overlay')) a.scrollIntoView({ block: 'nearest' }); }, 60);
    },
    onPro: (v, why) => setPro(v, why),
    onPurchaseError: msg => toast(msg || '결제가 완료되지 않았어요'),
    setAd: v => { st.adVisible = !!v; render(); },
    st
  };

  // ---------- 시작 ----------
  render();
  (async () => {
    loadAll(false);
    if (st.gpsOn) { const ok = await locate(false); if (ok) loadAll(false); }
  })();
})();
