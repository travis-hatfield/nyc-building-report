#!/usr/bin/env node
// Unit test for the commute estimator in js/app/commute.js (no DOM needed).
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const ctx = {fetch: null, esc: s => String(s), loadCommuteAnchor: () => null};
vm.createContext(ctx);
// haversineMiles lives in enrich.js; pull just that function out.
const enrich = readFileSync(join(root, 'js/app/enrich.js'), 'utf8');
vm.runInContext(enrich.match(/function haversineMiles[\s\S]*?\n}\n/)[0] + '\nvar subwayStationsPromise = null;', ctx);
vm.runInContext(readFileSync(join(root, 'js/app/commute.js'), 'utf8') +
  '\nthis.estimateCommute = estimateCommute; this.subwayBullet = subwayBullet;', ctx);

let pass = 0, fail = 0;
const check = (name, cond) => { cond ? pass++ : fail++; console[cond ? 'log' : 'error'](`  ${cond ? 'ok' : 'FAIL'} — ${name}`); };

// A tiny map: three stations on the 1/2/3 up the West Side, one on the 6 to the east.
const stations = [
  {name:'96 St',  lat:40.7939, lon:-73.9722, routes:['1','2','3']},
  {name:'72 St',  lat:40.7785, lon:-73.9819, routes:['1','2','3']},
  {name:'Chambers St', lat:40.7155, lon:-74.0093, routes:['1','2','3']},
  {name:'68 St-Hunter', lat:40.7685, lon:-73.9640, routes:['6']}
];
const est = (a, b, st = stations) => ctx.estimateCommute(a, b, st);

console.log('\nCommute estimator');
const near = est({lat:40.7940, lon:-73.9725}, {lat:40.7950, lon:-73.9710});
check('a short trip is a walk', near.mode === 'walk' && near.minutes >= 1);
const uws = est({lat:40.7945, lon:-73.9715}, {lat:40.7160, lon:-74.0090});
check('96 St to Chambers rides one line with no transfer', uws.mode === 'transit' && !uws.transfer && uws.routes.includes('1'));
check(`96 St to Chambers takes 25 to 45 min (got ${uws.minutes})`, uws.minutes >= 25 && uws.minutes <= 45);
const cross = est({lat:40.7945, lon:-73.9715}, {lat:40.7686, lon:-73.9642});
check('crosstown with no shared line counts a transfer or walks', cross.mode === 'walk' || cross.transfer === true);
check('without station data it falls back to walking', est({lat:40.7945, lon:-73.9715}, {lat:40.7160, lon:-74.0090}, []).mode === 'walk');
check('N/Q/R/W bullets use dark text on yellow', /color:#000/.test(ctx.subwayBullet('Q')));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
