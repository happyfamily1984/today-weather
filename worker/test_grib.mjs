import { readFileSync } from 'fs';
import { parseGrib2 } from './src/grib2.js';
const f = process.argv[2];
const ms = parseGrib2(readFileSync(f).buffer);
for (const m of ms) console.log(m.discipline, m.cat, m.num, 'lev', m.lev, m.levVal, 'fc', m.fcst, m.range, m.stat, m.ni, m.nj, m.lat1, m.lon1, m.lat2, m.lon2, m.scan, 'v100', m.values[100].toFixed(3));
