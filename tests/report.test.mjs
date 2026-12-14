#!/usr/bin/env node
// Building report: shareable URL, Open Data query cache, grade reasons.
// Loads the real page in jsdom with fetch mocked, like tests/smoke.mjs.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const appFiles = [...indexHtml.matchAll(/<script src="\/(js\/app\/[^"?]+)[^"]*"[^>]*><\/script>/g)].map(m => m[1]);
const appScripts = appFiles
  .map(f => `<script>${readFileSync(join(root, f), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`)
  .join('\n');
const html = indexHtml
  .replace(/<script src="\/js\/[^"]*"[^>]*><\/script>/g, '')
  .replace('</body>', () => `${appScripts}</body>`);

let pass = 0, fail = 0;
const check = (name, cond) => { if(cond){ pass++; console.log(`  ok - ${name}`); } else { fail++; console.error(`  FAIL - ${name}`); } };
const wait = ms => new Promise(r => setTimeout(r, ms));

function newApp(url, fetchImpl){
  const dom = new JSDOM(html, {
    url, runScripts: 'dangerously', pretendToBeVisual: true,
    beforeParse(window){
      window.fetch = fetchImpl;
      window.matchMedia = () => ({matches:false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}});
    }
  });
  return dom.window;
}
const ok = rows => ({ok:true, status:200, json: async () => rows});

async function testQueryCache(){
  console.log('\nOpen Data query cache');
  let calls = 0, fails = 0;
  const window = newApp('http://localhost/index.html', async url => {
    if(String(url).includes('fail')){ fails++; return {ok:false, status:500, json: async () => ({})}; }
    calls++;
    return ok([{id:'1'}]);
  });
  await wait(50);
  const get = window.eval('socrataGet');
  const P = q => new window.URLSearchParams({$where: q});
  const [a, b] = await Promise.all([get('abcd-1234', P('x=1')), get('abcd-1234', P('x=1'))]);
  check('two identical requests at once make one network call', calls === 1);
  const c = await get('abcd-1234', P('x=1'));
  check('a repeat request is served from cache', calls === 1 && c.rows[0].id === '1');
  a.rows[0].id = 'changed';
  check('callers get their own copies of rows', b.rows[0].id === '1' && c.rows[0].id === '1');
  await get('abcd-1234', P('x=2'));
  check('a different query goes to the network', calls === 2);
  await get('fail-0000', P('x=1')).catch(() => {});
  await get('fail-0000', P('x=1')).catch(() => {});
  check('failed requests are not cached', fails === 2);
  window.close();
}

async function testShareableUrl(){
  console.log('\nShareable report URL');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  await wait(50);
  const p = new window.URLSearchParams(window.location.search);
  check('tab title names the building', doc.title.startsWith('123 West 45 Street, Manhattan'));
  check('search puts the address in the URL', p.get('a') === '123' && p.get('s') === 'West 45 Street' && p.get('b') === 'MANHATTAN');
  doc.getElementById('clearBtn').click();
  check('Clear removes it again', window.location.search === '' && !doc.title.startsWith('123'));
  window.close();

  // Opening that URL runs the report.
  let asked = false;
  const w2 = newApp('http://localhost/index.html?a=123&s=West+45+Street&b=MANHATTAN', async url => {
    if(String(url).includes('data.cityofnewyork.us')) asked = true;
    return ok([]);
  });
  await wait(300);
  check('a shared link opens the report', asked && w2.document.querySelector('.report-hero h1')?.textContent.includes('123 West 45 Street'));
  w2.close();
}

async function testGradeReasons(){
  console.log('\nGrade reasons');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const grade = window.eval('computeBuildingGrade')({
    violations: {rows: [
      {violationstatus:'Open', class:'C'}, {violationstatus:'Open', class:'C'}, {violationstatus:'Open', class:'B'}
    ]},
    evictions: {rows: [{}]}
  });
  check('reasons are sorted biggest first', grade.reasons[0].points === 8 && grade.reasons[1].points === 6);
  const html = window.eval('renderGradeReasons')(grade);
  check('reason list shows points and text', html.includes('−8') && html.includes('1 executed eviction'));
  const clean = window.eval('renderGradeReasons')(window.eval('computeBuildingGrade')({}));
  check('a clean building says so', clean.includes('Nothing in the public record'));
  window.close();
}

async function testExploreGlance(){
  console.log('\nExplore at a glance');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const list = [0, 0, 3, 12, 40].map((open, i) => ({open, classC: i === 4 ? 2 : 0}));
  const html = window.eval('exploreGlanceHtml')(list);
  check('counts open violations', html.includes('>55<'));
  check('bands buildings by open violations', html.includes('None open: <b>2</b> (40%)') && html.includes('21+: <b>1</b> (20%)'));
  check('reports concentration in the worst buildings', html.includes('<b>73%</b>'));
  window.close();
}

async function testRecentSearches(){
  console.log('\nRecent searches');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const doc = window.document;
  check('first visit offers example buildings', doc.querySelectorAll('.recent-example').length === 3 && !doc.querySelector('.recent-chip:not(.recent-example)'));
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i = 0; i < 50 && !doc.querySelector('.recent-chip:not(.recent-example)'); i++) await wait(100);
  const chip = doc.querySelector('.recent-chip:not(.recent-example)');
  check('a finished report adds a chip with its grade', chip && chip.textContent.includes('123 West 45 Street') && chip.querySelector('.recent-grade'));
  doc.getElementById('houseNumber').value = '';
  chip.click();
  check('clicking a chip fills the form again', doc.getElementById('houseNumber').value === '123');
  doc.querySelector('.recent-clear').click();
  check('Forget clears them and brings back the examples', doc.querySelector('.recent-example') && window.localStorage.getItem('nycRecentSearches') === '[]');
  window.close();
}

async function testAffordableMix(){
  console.log('\nAffordable mix bars');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const bar = window.eval('affMixBar')('Income tiers', window.eval('AFF_TIERS'), {extremely_low: 1, low: 3});
  check('segments are sized by share', bar.includes('width:25%') && bar.includes('width:75%'));
  check('empty tiers are left out', !bar.includes('Very low'));
  check('nothing to show gives no bar', window.eval('affMixBar')('Unit mix', window.eval('AFF_BEDS'), {}) === '');
  window.close();
}

async function testScoutTypicalRent(){
  console.log('\nScout typical rent');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  window.eval(readFileSync(join(root, 'js', 'scout.js'), 'utf8'));
  const {typicalRents, median} = window.__scout;
  check('median of an even list averages the middle two', median([4, 1, 3, 2]) === 2.5);
  const L = [
    {neighborhood:'Harlem', beds:'1 bed', price:2000}, {neighborhood:'Harlem', beds:'1 bed', price:2400},
    {neighborhood:'Harlem', beds:'1 bed', price:2600}, {neighborhood:'Harlem', beds:'Studio', price:1800},
    {neighborhood:'Chelsea', beds:'1 bed', price:4000}
  ];
  const typical = typicalRents(L);
  check('uses same neighborhood and bedrooms when there are 3+', typical(L[0]).rent === 2400 && typical(L[0]).byBeds);
  check('falls back to the neighborhood', typical(L[3]).rent === 2200 && !typical(L[3]).byBeds);
  check('no comparison with fewer than 3 listings', typical(L[4]) === null);
  window.close();
}

async function testPeerStats(){
  console.log('\nNeighborhood comparison');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const peerStats = window.eval('peerStats');
  const keys = ['a','b','c','d','e','f','g','h','i','j'];
  const opens = new window.Map([['a',1],['b',2],['c',3],['d',4],['e',10]]);
  const s = peerStats(3, keys, opens);
  check('counts buildings with fewer and more open violations', s.fewer === 7 && s.more === 2);
  check('percentages and median', s.pctBetterThan === 70 && s.pctWorseThan === 20 && s.median === 1);
  check('too few buildings gives no comparison', peerStats(1, ['a','b'], opens) === null);
  check('a clean building reads as good', window.eval('peerHtml')('CLINTON', 0, peerStats(0, keys, opens)).includes('peer-compare good'));
  window.close();
}

async function testSocrataRetry(){
  console.log('\nOpen Data retry');
  let n = 0;
  const window = newApp('http://localhost/index.html', async url => {
    if(!String(url).includes('retry')) return ok([]);
    n++;
    if(String(url).includes('always')) return {ok:false, status:429, json: async () => ({})};
    return n === 1 ? {ok:false, status:503, json: async () => ({})} : ok([{id:'x'}]);
  });
  await wait(50);
  const get = window.eval('socrataGet');
  const r = await get('retry-0001', new window.URLSearchParams({q:'1'}));
  check('a 503 is retried once and then succeeds', n === 2 && r.rows[0].id === 'x');
  n = 0;
  const err = await get('always-retry', new window.URLSearchParams({q:'1'})).catch(e => e);
  check('a persistent 429 gives a readable message after one retry', n === 2 && /rate-limiting/.test(err.message));
  window.close();
}

async function testMoveInCalculator(){
  console.log('\nMove-in calculator');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const doc = window.document;
  doc.getElementById('calcRent').value = '3200';
  doc.getElementById('calcIncome').value = '110000';
  doc.getElementById('calcBrokerFeeType').value = 'percent';
  doc.getElementById('calcBrokerFeeValue').value = '15';
  doc.getElementById('calcRunBtn').click();
  const out = doc.getElementById('calcResult').innerHTML;
  check('shows the cost bar with a broker share', out.includes('calc-bar') && out.includes('Broker fee <b>47%</b>'));
  check('tiny shares read as <1%', out.includes('Application <b>&lt;1%</b>'));
  check('40x rule says how far short', out.includes('$128,000') && out.includes('short $18,000'));
  check('a broker fee brings up the FARE Act', out.includes('FARE Act'));
  window.close();
}

(async () => {
  await testMoveInCalculator();
  await testSocrataRetry();
  await testPeerStats();
  await testScoutTypicalRent();
  await testAffordableMix();
  await testRecentSearches();
  await testExploreGlance();
  await testQueryCache();
  await testShareableUrl();
  await testGradeReasons();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('Report test crashed:', e); process.exit(1); });
