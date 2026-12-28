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
  const compute = window.eval('computeBuildingGrade'), reasonsHtml = window.eval('renderGradeReasons'), blurb = window.eval('gradeBlurb');
  const loaded = extra => ({violations:{rows:[]}, bedbugs:{rows:[]}, dobComplaints:{rows:[]}, evictions:{rows:[]}, threeOneOne:{rows:[]}, ...extra});
  const some = {violations: {rows: [
      {violationstatus:'Open', class:'C'}, {violationstatus:'Open', class:'C'}, {violationstatus:'Open', class:'B'}
    ]}, evictions: {rows: [{}]}};
  const grade = compute(loaded(some));
  check('reasons are sorted biggest first', grade.reasons[0].points === 8 && grade.reasons[1].points === 6);
  const html = reasonsHtml(grade);
  check('reason list shows points and text', html.includes('−8') && html.includes('1 executed eviction'));
  const clean = compute(loaded({registrations:{rows:[{}]}}));
  check('a clean building says so', clean.grade === 'A' && reasonsHtml(clean).includes('Nothing in the public record'));

  // Failed or empty lookups must never read as a clean record.
  const down = compute({});
  check('no grade when the datasets failed', down.grade === '' && down.score === null && blurb(down).includes('Not enough data'));
  const {violations, ...noViolations} = loaded({registrations:{rows:[{}]}});
  check('no grade without violations', compute(noViolations).grade === '');
  const {threeOneOne, ...no311} = loaded({registrations:{rows:[{}]}});
  const partial = compute(no311);
  check('one other failure grades but says it is incomplete', partial.grade === 'A' && !window.eval('isFullGrade')(partial)
    && blurb(partial).includes("311 Service Requests didn't load") && !reasonsHtml(partial).includes('Nothing in the public record'));
  const none = compute(loaded());
  check('no grade when nothing matched the address', none.grade === '' && blurb(none).includes('No city records matched'));
  const flags = window.eval('renderRedFlags');
  check('red flags never claim all clear on missing data', !flags([], '', {}).includes('✅') && !flags([], '', loaded()).includes('✅'));
  const live = window.eval('computeLivabilityScore')({gradeInfo: down, resultsByKey: {}}, 'unavailable');
  check('livability has no score without data', live.overall === null && window.eval('renderLivabilityScore')(live).includes('Not enough data'));

  check('open count and Class C count describe the same violations', window.eval('buildViolationsSummary')([
    {violationstatus:'Open', class:'A'}, {violationstatus:'Close', class:'C'}]).includes('none at the most serious tier'));

  // Size: the same record weighs more in a small building than a tower.
  const ten = loaded({violations:{rows: Array.from({length:6}, () => ({violationstatus:'Open', class:'C'}))}});
  const [small, unknown, tower] = [{units:6}, null, {units:300}].map(p => compute(ten, p).score);
  check('score is weighed by apartments', small < unknown && unknown < tower && unknown === 82);
  const facts = window.eval('propertyFacts');
  check('lot units are averaged over its buildings', facts({unitsres:'200', numbldgs:'4', yearbuilt:'0', numfloors:'6'}).units === 50);
  check('an unknown year is left out', window.eval('propertyFactsText')(facts({unitsres:'1', yearbuilt:'0', numfloors:'0'})) === '1 apartment');
  window.close();
}

async function testOutageAndRetry(){
  console.log('\nReport during an outage, then Retry');
  let down = true;
  const day = n => new Date(Date.now() - n * 86400000).toISOString();
  const scrolled = [];
  const window = newApp('http://localhost/?a=100&s=Broadway&b=MANHATTAN', async url => {
    const u = String(url);
    if(u.includes('wvxf-dwi5')) return down ? {ok:false, status:500, json: async () => ({})}
      : ok([{violationstatus:'Open', class:'C', inspectiondate: day(5), bbl:'1000010001'}]);
    if(u.includes('eabe-havv')) return ok([
      {complaint_number:'1', status:'ACTIVE', date_entered:'02/01/2024', bin:'1000001'},
      {complaint_number:'2', status:'ACTIVE', date_entered:'12/01/2020', bin:'1000001'},
      {complaint_number:'3', status:'ACTIVE', date_entered:'01/01/2025', bin:'3000001'}]);
    if(u.includes('59kj-x8nc')) return ok([
      {casetype:'Tenant Action', casestatus:'PENDING', caseopendate: day(30), findingofharassment:'No Harassment'},
      {casetype:'Tenant Action/Harrassment', casestatus:'CLOSED', caseopendate: day(900), findingofharassment:'After Trial'}]);
    if(u.includes('rbx6-tga4')) return ok([{work_type:'Plumbing', permit_status:'Permit Issued', issued_date: day(20), expired_date: day(-300)}]);
    return ok([]);
  });
  window.Element.prototype.scrollIntoView = function(){ scrolled.push(this.id); };
  const doc = window.document;
  const settled = async test => { for(let i = 0; i < 60 && !test(); i++) await wait(100); };
  await settled(() => doc.getElementById('gradeCanvas')?.style.display === '');
  check('the report scrolls into view', scrolled.includes('results'));
  check('an outage shows no grade', doc.getElementById('gradeCanvasLetter').textContent === '?' && doc.getElementById('heroGradeLine').textContent === 'Not enough data to rate');
  check('DOB complaints from another borough are dropped, newest first',
    window.eval('datasetRowsCache.dobComplaints || dobComplaintRows').map(r => r.complaint_number).join() === '1,2');
  const flags = doc.querySelector('#sec-redflags .body').textContent;
  check('court cases are flagged', flags.includes('1 Housing Court finding of tenant harassment and 1 open Housing Court case'));
  check('DOB NOW permits are listed', doc.querySelector('#sec-dobNow .body').textContent.includes('Plumbing'));
  doc.getElementById('saveWatchlistBtn').click();
  const saved = () => window.eval('loadWatchlist()')[0];
  check('a failed dataset saves as unknown, not zero', saved().openViolations === null && saved().grade === null);
  window.eval('renderWatchlistPanel()');
  check('the Watchlist says it was not loaded', doc.querySelector('.cmp-table').textContent.includes('Not loaded'));

  down = false;
  doc.querySelector('#sec-violations [data-retry-key]').click();
  await settled(() => doc.getElementById('gradeCanvasLetter').textContent !== '?');
  check('Retry fills in the grade', /^[A-F]$/.test(doc.getElementById('gradeCanvasLetter').textContent));
  check('section links show open violations', doc.querySelector('[data-nav="sec-violations"] .rn-count').textContent === '1');
  scrolled.length = 0;
  doc.querySelector('[data-nav="sec-trends"]').click();
  check('a section link jumps without changing the address', scrolled[0] === 'sec-trends' && window.location.search.includes('a=100') && !window.location.hash);
  window.close();
}

async function testCloudMerge(){
  console.log('\nCloud sync: deletions');
  const window = newApp('http://localhost/index.html', async () => ok([]));
  await wait(50);
  const item = (id, savedAt) => ({id, savedAt, houseNumber:'1', street:'Main Street', borough:'BROOKLYN'});
  const ago = d => new Date(Date.now() - d * 86400000).toISOString();
  const put = list => window.localStorage.setItem('nycAptWatchlist', JSON.stringify(list));
  const ids = m => m.watchlist.map(x => x.id).sort().join();
  const merge = window.eval('mergeWithCloud');
  put([item('a', ago(5)), item('b', ago(5))]);
  check('deleted on another device stays deleted here', ids(merge({watchlist:[item('b', ago(5))], deletions:{watchlist:{a: ago(1)}}}, 'cloud')) === 'b');
  check('items saved only on the other device arrive', ids(merge({watchlist:[item('c', ago(1))]}, 'local')) === 'a,b,c');
  check('saved again after a deletion stays', ids(merge({deletions:{watchlist:{a: ago(9)}}}, 'local')) === 'a,b');
  window.eval('removeFromWatchlist')('a');
  check('a deletion here is not undone by the cloud', ids(merge({watchlist:[item('a', ago(5)), item('b', ago(5))]}, 'cloud')) === 'b');

  // A whole push against a fake Firestore.
  let cloud = {watchlist:[item('a', ago(5)), item('z', ago(2))]};
  window.__fake = {runTransaction: (db, fn) => fn({get: async () => ({exists: () => true, data: () => cloud}), set: (ref, d) => { cloud = d; }})};
  await window.eval('fbDocRef = {}; fbFsMod = window.__fake; pushToCloud()');
  check('a push keeps the other device\'s items and drops deleted ones', ids(cloud) === 'b,z' && !!cloud.deletions.watchlist.a);
  check('this device picks up the merge', window.eval('loadWatchlist()').length === 2);
  window.close();
}

async function testExactFirst(){
  console.log('\nHPD complaints: exact street first');
  const asked = [];
  const window = newApp('http://localhost/index.html', async url => {
    const where = new URL(String(url), 'http://localhost').searchParams.get('$where') || '';
    if(String(url).includes('ygpa-z7cr')){
      asked.push(where);
      return ok(where.includes("'WEST 72 STREET'") || where.includes(' like ') ? [{complaint_id:'1'}] : []);
    }
    return ok([]);
  });
  await wait(50);
  const run = street => window.eval(`fetchDataset(DATASETS.find(d => d.key === 'hpdComplaints'), {houseNumber:'1', streetTokens: streetTokens('${street}'), borough:'MANHATTAN'})`);
  await run('W 72nd St');
  check('a full street name needs only the fast query', asked.length === 1 && asked[0].includes('street_name in(') && !asked[0].includes(' like '));
  const partial = await run('Lenox');
  check('a partial name falls back to the wildcard query', asked.length === 3 && partial.rows.length === 1);
  asked.length = 0;
  await run('Riverside Drive');
  check('a full name with no complaints skips the slow query', asked.length === 1);
  await run('72 Street');
  check('a numbered street without East or West still gets the wide search', asked.length === 3);
  check('sun times are New York times', /^7:20\sAM$/.test(window.eval('fmtTime')(new window.Date('2026-12-28T12:20:00Z'))));
  window.close();
}

async function testAffordableTotals(){
  console.log('\nAffordable projects: every match is counted');
  const rows = Array.from({length: 150}, (_, i) => ({project_id: String(Math.floor(i / 2)), project_name:'P' + i, borough:'Bronx', all_counted_units:'10', studio_units:'10'}));
  const window = newApp('http://localhost/index.html', async url => {
    const limit = Number(new URL(String(url), 'http://localhost').searchParams.get('$limit'));
    return ok(String(url).includes('hg8x-zxpr') ? rows.slice(0, limit) : []);
  });
  await wait(50);
  await window.eval('runAffordableSearch()');
  const doc = window.document, cards = () => doc.querySelectorAll('#affResults .aff-project').length;
  check('counts all projects, not the first 100 buildings', doc.getElementById('affStatus').textContent.startsWith('75 projects') && doc.getElementById('affResults').textContent.includes('1,500'));
  check('shows cards a page at a time', cards() === 60);
  doc.querySelector('.aff-more').click();
  check('Show more adds the rest and goes away', cards() === 75 && doc.querySelector('.aff-more').hidden);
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
  const window = newApp('http://localhost/index.html', async url => ok(String(url).includes('wvxf-dwi5') ? [{violationstatus:'Close', class:'A'}] : []));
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
  check('uses same neighborhood and bedrooms when there are 3+', typical(L[0]).rent === 2400 && typical(L[0]).n === 3);
  check('never compares a studio with 1 bedrooms', typical(L[3]) === null);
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
  await testAffordableTotals();
  await testExploreGlance();
  await testQueryCache();
  await testShareableUrl();
  await testGradeReasons();
  await testOutageAndRetry();
  await testCloudMerge();
  await testExactFirst();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('Report test crashed:', e); process.exit(1); });
