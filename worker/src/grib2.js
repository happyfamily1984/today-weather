// 최소 GRIB2 해독기: NOMADS grib filter 가 잘라 준 작은 위경도 격자(템플릿 3.0, 4.0/4.8, 5.0 단순 패킹)만 지원
export function parseGrib2(buf) {
  const b = new Uint8Array(buf), dv = new DataView(buf instanceof ArrayBuffer ? buf : buf.buffer);
  const out = [];
  let p = 0;
  while (p + 16 <= b.length) {
    if (!(b[p] === 0x47 && b[p + 1] === 0x52 && b[p + 2] === 0x49 && b[p + 3] === 0x42)) { p++; continue; }
    const discipline = b[p + 6];
    const total = Number(dv.getBigUint64(p + 8));
    const end = p + total;
    let q = p + 16;
    const m = { discipline };
    while (q < end - 4) {
      if (b[q] === 0x37 && b[q + 1] === 0x37 && b[q + 2] === 0x37 && b[q + 3] === 0x37) break;
      const len = dv.getUint32(q), sec = b[q + 4];
      if (sec === 3) {
        const tpl = dv.getUint16(q + 12);
        if (tpl !== 0) throw new Error('grid template ' + tpl);
        m.ni = dv.getUint32(q + 30); m.nj = dv.getUint32(q + 34);
        m.lat1 = sgn32(dv.getUint32(q + 46)) / 1e6; m.lon1 = sgn32(dv.getUint32(q + 50)) / 1e6;
        m.lat2 = sgn32(dv.getUint32(q + 55)) / 1e6; m.lon2 = sgn32(dv.getUint32(q + 59)) / 1e6;
        m.di = dv.getUint32(q + 63) / 1e6; m.dj = dv.getUint32(q + 67) / 1e6; m.scan = b[q + 71];
      } else if (sec === 4) {
        const tpl = dv.getUint16(q + 7);
        m.cat = b[q + 9]; m.num = b[q + 10];
        m.unit = b[q + 17]; m.fcst = dv.getUint32(q + 18);
        m.lev = b[q + 22]; m.levScale = b[q + 23]; m.levVal = dv.getUint32(q + 24);
        m.range = null;
        if (tpl === 8) { // 시간 범위(누적·평균): 통계 처리 종류 + 기간
          m.stat = b[q + 46 + 0]; // typeOfStatisticalProcessing
          m.rangeLen = dv.getUint32(q + 49);
          m.range = [m.fcst, m.fcst + m.rangeLen];
        } else if (tpl !== 0) throw new Error('product template ' + tpl);
      } else if (sec === 5) {
        const tpl = dv.getUint16(q + 9);
        if (tpl !== 0) throw new Error('packing template ' + tpl);
        m.n = dv.getUint32(q + 5);
        m.R = dv.getFloat32(q + 11); m.E = sgn16(dv.getUint16(q + 15)); m.D = sgn16(dv.getUint16(q + 17)); m.nbits = b[q + 19];
      } else if (sec === 6) {
        if (b[q + 5] !== 255) throw new Error('bitmap not supported');
      } else if (sec === 7) {
        m.dataStart = q + 5; m.dataEnd = q + len;
      }
      q += len;
    }
    m._b = b;
    Object.defineProperty(m, 'values', { get() { return this._v || (this._v = unpackSimple(this._b, this)); } });
    out.push(m);
    p = end;
  }
  return out;
}
const sgn32 = v => (v & 0x80000000) ? -(v & 0x7fffffff) : v;
const sgn16 = v => (v & 0x8000) ? -(v & 0x7fff) : v;
function unpackSimple(b, m) {
  const n = m.n, vals = new Float64Array(n);
  const ref = m.R, e2 = Math.pow(2, m.E), d10 = Math.pow(10, -m.D), nb = m.nbits;
  if (nb === 0) { vals.fill(ref * d10); return vals; }
  // 비트 누적기로 읽기(nb <= 24)
  let pos = m.dataStart, acc = 0, have = 0;
  const mask = (1 << nb) - 1;
  for (let i = 0; i < n; i++) {
    while (have < nb) { acc = ((acc << 8) | b[pos++]) >>> 0; have += 8; }
    const x = (acc >>> (have - nb)) & mask;
    have -= nb; acc &= (1 << have) - 1;
    vals[i] = (ref + x * e2) * d10;
  }
  return vals;
}
