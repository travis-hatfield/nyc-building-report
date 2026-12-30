#!/usr/bin/env node
/**
 * Smoke test for index.html — loads the real app in jsdom (with all network calls
 * mocked), drives it through the actual DOM the way a user would, and asserts on
 * the resulting HTML. No test framework, no build step: this app is a single
 * static file with no bundler, so the test stays the same shape.
 *
 * Run: node tests/smoke.mjs
 * (needs `jsdom` — if you don't have it, `npm install --no-save jsdom` first)
 *
 * This exists because a "fix" to fetchNearbyPOIs's error handling shipped, looked
 * correct in isolated testing, and was still wrong in production (Node's fetch and
 * the browser's fetch didn't agree on how AbortController.abort(reason) surfaces
 * to the caught error). A couple of minutes running this before every deploy is a
 * lot cheaper than that back-and-forth.
 *
 * Add a case here whenever you fix a bug that wasn't obvious from reading the code
 * — that's exactly the kind of regression this is meant to catch next time.
 */
import { JSDOM } from 'jsdom';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const __dirname = dirname(fileURLToPath(import.meta.url));
// The app's code lives in js/app/*.js, which jsdom won't fetch. Inline each file, in the
// order index.html loads them, at the end of <body> so they run after the DOM exists, as
// the `defer` attribute does in a browser. Each stays its own <script>, as in the page.
const indexHtml = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
const appFiles = [...indexHtml.matchAll(/<script src="\/(js\/app\/[^"?]+)[^"]*"[^>]*><\/script>/g)].map(m => m[1]);
const appScripts = appFiles
  .map(f => `<script>${readFileSync(join(__dirname, '..', f), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`)
  .join('\n');
const html = indexHtml
  .replace(/<script src="\/js\/[^"]*"[^>]*><\/script>/g, '')
  .replace('</body>', () => `${appScripts}</body>`);

let pass = 0, fail = 0;
function check(name, cond){
  if(cond){ pass++; console.log(`  ok — ${name}`); }
  else { fail++; console.error(`  FAIL — ${name}`); }
}
function wait(ms){ return new Promise(r => setTimeout(r, ms)); }

// The same page plus scripts outside js/app/ (e.g. js/scout.js), for tests of those tabs.
function htmlWith(files){
  const extra = files.map(f => `<script>${readFileSync(join(__dirname, '..', f), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`).join('\n');
  return html.replace('</body>', () => `${extra}</body>`);
}

function newApp(fetchImpl, {scripts = [], beforeParse, url = 'http://localhost/index.html'} = {}){
  const dom = new JSDOM(scripts.length ? htmlWith(scripts) : html, {
    url,
    runScripts: 'dangerously',
    resources: undefined,
    pretendToBeVisual: true,
    beforeParse(window){
      window.fetch = fetchImpl(window);
      if(beforeParse) beforeParse(window);
      window.matchMedia = window.matchMedia || (() => ({
        matches:false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}
      }));
    }
  });
  return dom.window;
}

async function testDobYearFilter(){
  console.log('\nDOB Complaints year filter');
  const rows = [
    {complaint_number:'1', date_entered:'2024-05-01', complaint_category:'45', status:'ACTIVE'},
    {complaint_number:'2', date_entered:'2021-01-15', complaint_category:'46', status:'CLOSED'},
  ];
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('eabe-havv')) return { ok:true, status:200, json: async () => rows };
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i=0;i<50;i++){ await wait(100); if(!doc.getElementById('sec-dobComplaints')?.querySelector('.loading')) break; }
  const select = doc.getElementById('dobYearFilter');
  select.value = '2024';
  select.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(50);
  const rowCount = (doc.getElementById('dobCfDynamic').innerHTML.match(/<tr class="expandable"/g) || []).length;
  check('filtering to 2024 onward leaves exactly 1 row', rowCount === 1);

  // Keyboard and screen-reader state on the same section.
  const sec = doc.getElementById('sec-dobComplaints');
  const row = sec.querySelector('tr.expandable');
  row.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  await wait(50);
  check('Enter on a complaint row opens its detail', row.getAttribute('aria-expanded') === 'true' && row.nextElementSibling?.classList.contains('detail-row'));

  // Stat filter cards: a minimal section built with the app's own statCard().
  const box = doc.createElement('div');
  box.className = 'card'; box.id = 'sec-testStats';
  box.innerHTML = `<div class="summary-grid">${window.statCard(2, 'All', '', {scope:'testStats'})}${window.statCard(1, 'Heat', '', {scope:'testStats', attr:'cat', value:'heat'})}</div>
    <table><tbody><tr data-cat="heat"><td>a</td></tr><tr data-cat="noise"><td>b</td></tr></tbody></table>`;
  doc.getElementById('results').appendChild(box);
  const heat = box.querySelectorAll('.stat.clickable')[1];
  check('stat filter cards start unpressed', heat.getAttribute('aria-pressed') === 'false');
  heat.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  check('the chosen stat filter is marked pressed', heat.getAttribute('aria-pressed') === 'true'
    && box.querySelectorAll('[aria-pressed="true"]').length === 1);
  check('the row count note is a live status', box.querySelector('.filter-note')?.getAttribute('role') === 'status');
}

async function testAddressMatching(){
  console.log('\nAddress matching: numbered streets and house numbers');
  let where = '';
  const window = newApp(() => async (url) => {
    const u = new URL(String(url), 'http://localhost/');
    if(u.pathname.includes('erm2-nwe9')) where = u.searchParams.get('$where') || '';
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '350';
  doc.getElementById('streetName').value = '5th Avenue';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i=0;i<50 && !where;i++) await wait(100);
  check('311 uses exact addresses, not wildcards', where.startsWith('incident_address in(') && !where.includes(' like '));
  check('tries 5, 5TH and FIFTH', ['5 AVENUE','5TH AVENUE','FIFTH AVENUE'].every(v => where.includes(`'350 ${v}'`)));

  // 311 stores some names abbreviated and others spelled out, so both must be tried.
  for(const [typed, expected] of [
    ['Ft Washington Ave', ['FT WASHINGTON AVENUE','FORT WASHINGTON AVENUE']],
    ['Saint Nicholas Ave', ['ST NICHOLAS AVENUE','SAINT NICHOLAS AVENUE']],
    ['St. Marks Pl', ['ST MARKS PLACE','SAINT MARKS PLACE']],
  ]){
    for(let i=0;i<50 && doc.getElementById('searchBtn').disabled;i++) await wait(100);
    where = '';
    doc.getElementById('houseNumber').value = '100';
    doc.getElementById('streetName').value = typed;
    doc.getElementById('searchBtn').click();
    for(let i=0;i<50 && !where;i++) await wait(100);
    check(`"${typed}" tries ${expected.join(' and ')}`, expected.every(v => where.includes(`'100 ${v}'`)));
  }
}

async function testGlobalYearFilter(){
  console.log('\nCheck an Address: global year filter cascades to every section at once');
  const hpdComplaints = [
    {major_category:'PLUMBING', received_date:'2022-01-01', complaint_status:'CLOSE'},
    {major_category:'HEAT/HOT WATER', received_date:'2012-01-01', complaint_status:'CLOSE'},
  ];
  const threeOneOne = [
    {unique_key:'1', created_date:'2024-06-01', complaint_type:'Noise', status:'Closed'},
    {unique_key:'2', created_date:'2016-06-01', complaint_type:'Noise', status:'Closed'},
  ];
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('ygpa-z7cr')) return { ok:true, status:200, json: async () => hpdComplaints };
    if(u.includes('erm2-nwe9')) return { ok:true, status:200, json: async () => threeOneOne };
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i=0;i<50;i++){ await wait(100); if(!doc.getElementById('sec-permits')?.querySelector('.loading')) break; }
  await wait(100);

  const dataRows = id => (doc.getElementById(id).innerHTML.match(/<tr[ >]/g) || []).length - 1; // minus the header row
  check('both sections start showing all their rows', dataRows('hpdComplaintsDynamic') === 2 && dataRows('threeOneOneDynamic') === 2);

  const globalSel = doc.getElementById('globalYearFilter');
  globalSel.value = '2020';
  globalSel.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(100);
  check('setting the global filter to 2020 drops HPD Complaints to just the 2022 row', dataRows('hpdComplaintsDynamic') === 1);
  check('...and drops 311 Requests to just the 2024 row, in the same action', dataRows('threeOneOneDynamic') === 1);
  check("311's own per-section select reflects the applied year", doc.getElementById('threeOneOneYearFilter').value === '2020');

  globalSel.value = '';
  globalSel.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(100);
  check('resetting to "full history" brings every row back in both sections', dataRows('hpdComplaintsDynamic') === 2 && dataRows('threeOneOneDynamic') === 2);
}

// What's Nearby calls our own proxy at /api/overpass, which races the public
// Overpass mirrors server-side (see api/overpass.js and tests/overpass.test.mjs
// for the race, retry and empty-answer rules). These tests only cover the
// browser's side of that contract.
const GEOCODE_OK = { ok:true, status:200, json: async () => ([{lat:'40.7484', lon:'-73.9857', display_name:'Test Address, Manhattan, NY'}]) };
function stubLeaflet(window){
  window.L = {
    map(){ return { setView(){return this;}, invalidateSize(){}, removeLayer(){} }; },
    tileLayer(){ return { addTo(){} }; },
    marker(){ return { bindPopup(){return this;}, addTo(){return this;} }; },
    divIcon(){ return {}; },
    layerGroup(){ return { addTo(){return this;} }; }
  };
}
async function searchNearby(window, address){
  await wait(200);
  const doc = window.document;
  doc.querySelector('[data-tab="nearby"]').click();
  doc.getElementById('nearbyInput').value = address;
  doc.getElementById('nearbyGoBtn').click();
  return doc;
}

async function testNearbyFetchesOnlySelectedCategories(){
  console.log('\nWhat\'s Nearby: initial search fetches only checked categories, toggle fetches on demand');
  const queries = [];
  let directMirrorCalls = 0;
  const window = newApp(() => async (url, opts) => {
    const u = String(url);
    if(u.includes('nominatim')) return GEOCODE_OK;
    if(u.includes('/api/overpass')){
      queries.push(new URL(u, 'http://localhost').searchParams.get('query'));
      return { ok:true, status:200, json: async () => ({elements: []}) };
    }
    if(u.includes('overpass')) directMirrorCalls++;
    return { ok:true, status:200, json: async () => [] };
  });
  stubLeaflet(window);
  const doc = await searchNearby(window, 'Test Address');
  await wait(500);
  check('initial search makes exactly one /api/overpass request', queries.length === 1);
  check('the browser never calls a public Overpass mirror directly', directMirrorCalls === 0);
  check('initial query excludes an unchecked category (parks)', !queries[0]?.includes('leisure'));
  check('initial query includes a checked category (cafe)', queries[0]?.includes('amenity') && queries[0]?.includes('cafe'));

  const parksToggle = doc.querySelector('.nearby-toggle input[data-cat="parks"]');
  parksToggle.checked = true;
  parksToggle.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(500);
  check('toggling on Parks makes exactly one more request', queries.length === 2);
  check('that follow-up request only asks for parks, not everything again', queries[1]?.includes('leisure') && !queries[1]?.includes('shop'));

  // Toggling it back on again later shouldn't refetch: already cached.
  parksToggle.checked = false;
  parksToggle.dispatchEvent(new window.Event('change', {bubbles:true}));
  parksToggle.checked = true;
  parksToggle.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(500);
  check('re-toggling an already-fetched category does not refetch', queries.length === 2);
}

async function testNearbyShowsProxyResults(){
  console.log('\nWhat\'s Nearby: elements returned by the proxy show up in the list');
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('nominatim')) return GEOCODE_OK;
    if(u.includes('/api/overpass')) return { ok:true, status:200, json: async () => ({elements: [
      {type:'node', lat:40.749, lon:-73.985, tags:{amenity:'cafe', name:'Best Bagel & Coffee'}}
    ]}) };
    return { ok:true, status:200, json: async () => [] };
  });
  stubLeaflet(window);
  const doc = await searchNearby(window, 'Test Address');
  await wait(500);
  const listHtml = doc.getElementById('nearbyList').innerHTML;
  check('the cafe from the proxy is listed', listHtml.includes('Best Bagel'));
  check('does NOT show the empty state', !listHtml.includes('Nothing found'));
  check('status shows the search succeeded', doc.getElementById('nearbyStatus').innerHTML.includes('Centered on'));
}

async function testNearbyProxyErrorMessage(){
  console.log('\nWhat\'s Nearby: a proxy error (every mirror down) is explained, and the proxy is not called again');
  let calls = 0;
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('nominatim')) return GEOCODE_OK;
    if(u.includes('/api/overpass')){
      calls++;
      return { ok:false, status:502, json: async () => ({error:'All Overpass mirrors failed', detail:'Overpass mirror lz4.overpass-api.de timed out'}) };
    }
    return { ok:true, status:200, json: async () => [] };
  });
  stubLeaflet(window);
  // Shrink the waits between direct tries at the mirrors.
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 3000 ? 20 : ms, ...args);
  const logged = [];
  window.console.error = (...a) => logged.push(a.map(e => e && e.message || String(e)).join(' '));
  const doc = await searchNearby(window, 'Test Address');
  await wait(700);
  const statusText = doc.getElementById('nearbyStatus').innerHTML;
  check('the proxy is called once (it does its own retry server-side)', calls === 1);
  check('the status says the map service is busy, without blaming the address', statusText.includes('err') && statusText.includes('map service is busy') && !statusText.includes('more specific address'));
  check('the console keeps the 502 and the proxy\'s detail', logged.some(l => l.includes('502') && l.includes('timed out')));
}

async function testNearbyAbortMessage(){
  console.log('\nWhat\'s Nearby: a hung proxy request ends in a plain message, not the generic browser one');
  const window = newApp(win => async (url, opts) => {
    const u = String(url);
    if(u.includes('nominatim')) return GEOCODE_OK;
    if(u.includes('/api/overpass')){
      return new Promise((resolve, reject) => {
        opts?.signal?.addEventListener('abort', () => reject(new win.DOMException('signal is aborted without reason', 'AbortError')));
      });
    }
    return { ok:true, status:200, json: async () => [] };
  });
  stubLeaflet(window);
  // Shrink the client's 45s proxy limit and the waits between direct tries.
  const realSetTimeout = window.setTimeout.bind(window);
  window.setTimeout = (fn, ms, ...args) => realSetTimeout(fn, ms >= 3000 ? 50 : ms, ...args);
  const doc = await searchNearby(window, 'Test Address');
  await wait(500);
  const statusText = doc.getElementById('nearbyStatus').innerHTML;
  check('says the map service is busy', statusText.includes('map service is busy'));
  check('does NOT show the generic browser abort message', !statusText.includes('signal is aborted without reason'));
}

async function testNearbyStripsUnitSuffixBeforeGeocoding(){
  console.log('\nWhat\'s Nearby: an apartment/unit number in the address no longer breaks geocoding');
  // Verified live against Nominatim: "123 West 45th Street" finds a match,
  // "123 West 45th Street Apt 4B" finds ZERO results — Nominatim doesn't
  // gracefully ignore a unit suffix, the whole query just fails. Since typing
  // an apartment number is the single most natural thing to do when checking
  // the address on your own lease, this silently broke a very common case.
  let geocodedQuery = null;
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('nominatim')){
      geocodedQuery = new URL(u).searchParams.get('q');
      return { ok:true, status:200, json: async () => ([{lat:'40.7484', lon:'-73.9857', display_name:'123 West 45th Street, Manhattan, NY'}]) };
    }
    if(u.includes('overpass')) return { ok:true, status:200, json: async () => ({elements: []}) };
    return { ok:true, status:200, json: async () => [] };
  });
  window.L = {
    map(){ return { setView(){return this;}, invalidateSize(){}, removeLayer(){} }; },
    tileLayer(){ return { addTo(){} }; },
    marker(){ return { bindPopup(){return this;}, addTo(){return this;} }; },
    divIcon(){ return {}; },
    layerGroup(){ return { addTo(){return this;} }; }
  };
  await wait(200);
  const doc = window.document;
  doc.querySelector('[data-tab="nearby"]').click();
  doc.getElementById('nearbyInput').value = '123 West 45th Street Apt 4B, New York, NY';
  doc.getElementById('nearbyGoBtn').click();
  await wait(300);
  // parseInput recognizes "New York" as a borough token here, so the query this
  // builds is "123 West 45th Street, Manhattan, NY" — the point of this check
  // is just that "Apt 4B" is gone, not the exact borough phrasing around it.
  check('the unit suffix ("Apt 4B") was stripped before hitting the geocoder',
    geocodedQuery && geocodedQuery.includes('123 West 45th Street') && !geocodedQuery.toLowerCase().includes('apt'));
  check('the search still succeeded end to end', doc.getElementById('nearbyStatus').innerHTML.includes('Centered on'));

  // A hyphenated Queens-style house number must survive untouched — it looks
  // superficially similar to a stripped unit-suffix pattern but isn't one.
  geocodedQuery = null;
  doc.getElementById('nearbyInput').value = '35-30 Vernon Blvd, Astoria, NY';
  doc.getElementById('nearbyGoBtn').click();
  await wait(300);
  check('a hyphenated house number (Queens-style) is left alone', geocodedQuery && geocodedQuery.startsWith('35-30 Vernon Blvd'));
}

function testBaseMap(){
  console.log('\nMaps: background tiles need no API key');
  const code = ['nearby', 'watchlist', 'blockmap'].map(f => readFileSync(join(__dirname, '..', 'js', 'app', f + '.js'), 'utf8')).join('\n');
  check('every map uses the shared OpenStreetMap background', (code.match(/addBaseMap\(L, \w+\);/g) || []).length === 4 && !/cartocdn/.test(code));
}

async function testWatchlistListingScraper(){
  console.log('\nWatchlist: listing-link scraper add/success/remove flow');
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('wvxf-dwi5')) return { ok:true, status:200, json: async () => [{novissueddate:'2024-01-01', violationstatus:'Open', class:'B'}] };
    if(u.includes('/api/scrape-listing')){
      return { ok:true, status:200, json: async () => ({
        ok:true, title:'Cute 1BR', image:'https://example.com/img.jpg', price:'$2,800', beds:1, sqft:600, source:'openigloo.com', fetchedAt:new Date().toISOString()
      })};
    }
    return { ok:true, status:200, json: async () => [] };
  });
  window.prompt = () => 'https://www.openigloo.com/listing/abc123';
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i=0;i<50;i++){ await wait(100); if(!doc.getElementById('sec-permits')?.querySelector('.loading')) break; }
  await wait(100);
  const heroSave = doc.getElementById('heroSaveBtn');
  check('the hero Save button is ready once the report has loaded', !heroSave.disabled && heroSave.textContent === 'Save to Watchlist');
  heroSave.click();
  check('the hero Save button stores the building', JSON.parse(window.localStorage.getItem('nycAptWatchlist') || '[]').length === 1);
  check('the hero Save button shows that it saved', heroSave.textContent.includes('Saved'));
  heroSave.click();
  check('clicking it again opens the Watchlist', doc.getElementById('tab-watchlist').classList.contains('active'));
  await wait(100);

  const addBtn = doc.querySelector('.add-listing-btn');
  check('"+ Add link" button shows for a watchlist item with no listing yet', !!addBtn);
  addBtn.click(); // triggers mocked window.prompt -> setWatchlistListingUrl -> fetchListingDetails
  await wait(200);
  check('a successful scrape renders a listing card', !!doc.querySelector('.cmp-listing-card'));
  check('extracted price/beds/sqft show in the card', doc.querySelector('.cmp-listing-price')?.textContent.includes('$2,800'));
  check('extracted image renders', doc.querySelector('.cmp-listing-card img')?.src === 'https://example.com/img.jpg');
  check('Monthly Rent auto-fills from the extracted price ($2,800 -> 2800)', doc.querySelector('.cmp-rent')?.value === '2800');

  doc.querySelector('.remove-listing-btn').click();
  await wait(100);
  check('removing the listing link reverts to the "+ Add link" state', !!doc.querySelector('.add-listing-btn') && !doc.querySelector('.cmp-listing-card'));

  // A rent the user already typed in on purpose (e.g. a negotiated figure)
  // must never get silently overwritten by a later scrape.
  const rentInput = doc.querySelector('.cmp-rent');
  rentInput.value = '3500';
  rentInput.dispatchEvent(new window.Event('change', {bubbles:true}));
  await wait(50);
  doc.querySelector('.add-listing-btn').click();
  await wait(200);
  check('an already-typed rent is NOT overwritten by a scraped price', doc.querySelector('.cmp-rent')?.value === '3500');
}

async function testWatchlistCommute(){
  console.log('\nWatchlist: commute column');
  const stations = [
    {stop_name:'96 St', daytime_routes:'1 2 3', gtfs_latitude:'40.7939', gtfs_longitude:'-73.9722', complex_id:'1'},
    {stop_name:'Chambers St', daytime_routes:'1 2 3', gtfs_latitude:'40.7155', gtfs_longitude:'-74.0093', complex_id:'2'}
  ];
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('39hk-dx4f')) return { ok:true, status:200, json: async () => stations };
    if(u.includes('geosearch')) return { ok:true, status:200, json: async () => ({features:[{geometry:{coordinates:[-73.9715, 40.7945]}, properties:{label:'x'}}]}) };
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  window.localStorage.setItem('nycAptCommuteAnchor', JSON.stringify({address:'Chambers', displayName:'Chambers St, Manhattan', lat:40.7160, lon:-74.0090}));
  // No lat/lon saved: the column has to geocode it first.
  window.localStorage.setItem('nycAptWatchlist', JSON.stringify([{id:'MANHATTAN|250|WEST 96 STREET', houseNumber:'250', street:'West 96 Street', borough:'MANHATTAN', openViolations:0, evictions:0, bedbugs:false, savedAt:new Date().toISOString(), checkedAt:new Date().toISOString()}]));
  window.document.querySelector('[data-tab="watchlist"]').click();
  await wait(200);
  const cell = window.document.querySelector('.cmp-commute');
  check('commute cell shows estimated minutes', /~\d+ min/.test(cell?.textContent || ''));
  check('commute cell shows the 1 train bullet', !!cell?.querySelector('.sub-bullet'));
  check('geocoded coords are saved on the entry', JSON.parse(window.localStorage.getItem('nycAptWatchlist'))[0].lat === 40.7945);
  window.close();
}

async function testStationsRetry(){
  console.log('\nSubway stations: a failed download is tried again');
  let calls = 0;
  const window = newApp(() => async (url) => {
    if(!String(url).includes('39hk-dx4f')) return { ok:true, status:200, json: async () => [] };
    if(++calls === 1) return { ok:false, status:503, json: async () => ({}) };
    return { ok:true, status:200, json: async () => [
      {stop_name:'Far', daytime_routes:'1', gtfs_latitude:'40.80', gtfs_longitude:'-73.96', complex_id:'2'},
      {stop_name:'Near', daytime_routes:'A C', gtfs_latitude:'40.7601', gtfs_longitude:'-73.98', complex_id:'1'},
      {stop_name:'Near, other platform', daytime_routes:'E', gtfs_latitude:'40.7602', gtfs_longitude:'-73.98', complex_id:'1'}] };
  });
  await wait(100);
  const here = {lat:40.76, lon:-73.98};
  await window.fetchNearestSubwayStations(here).catch(() => {});
  const found = await window.fetchNearestSubwayStations(here).catch(() => []);
  check('the next report gets the stations, one per complex, nearest first', calls === 2 && found.map(s => s.name).join() === 'Near,Far');
  window.close();
}

async function testWatchlistCompareGrid(){
  console.log('\nWatchlist: compare charts');
  const window = newApp(() => async () => ({ ok:true, status:200, json: async () => [] }));
  await wait(200);
  const base = {borough:'MANHATTAN', evictions:0, bedbugs:false, savedAt:new Date().toISOString(), checkedAt:new Date().toISOString()};
  window.localStorage.setItem('nycAptWatchlist', JSON.stringify([
    {...base, id:'a', houseNumber:'1', street:'Main Street', openViolations:12, complaints:30, rent:3000},
    {...base, id:'b', houseNumber:'2', street:'Main Street', openViolations:3, rent:2500}
  ]));
  window.document.querySelector('[data-tab="watchlist"]').click();
  await wait(100);
  const charts = [...window.document.querySelectorAll('.wc-chart')];
  check('six compare charts render for two saved buildings', charts.length === 6);
  const viol = charts.find(c => c.querySelector('h3').textContent === 'Open violations');
  const rows = viol ? [...viol.querySelectorAll('.wc-row')] : [];
  check('fewest open violations gets the star', rows.length === 2 && !rows[0].querySelector('.wc-best') && !!rows[1].querySelector('.wc-best'));
  check('the larger value draws the full-width bar', parseFloat(rows[0]?.querySelector('.wc-bar')?.style.width) === 100);
  const compl = charts.find(c => c.querySelector('h3').textContent.startsWith('HPD complaints'));
  check('table rows carry the same numbered color badge as the charts', [...window.document.querySelectorAll('.cmp-table .cmp-num')].map(e => e.textContent).join(',') === '1,2');
  check('a missing complaint count shows a dash and a hint', compl?.querySelectorAll('.wc-bar').length === 1 && !!compl.querySelector('.wc-note'));
  window.close();
}

async function testBlockMap(){
  console.log('\nReport: On This Block map');
  const block = [
    {latitude:'40.7601', longitude:'-73.9840', complaint_type:'Noise - Residential', incident_address:'125 WEST 45 STREET'},
    {latitude:'40.7601', longitude:'-73.9840', complaint_type:'Noise - Street/Sidewalk', incident_address:'125 WEST 45 STREET'},
    {latitude:'40.7603', longitude:'-73.9845', complaint_type:'HEAT/HOT WATER', incident_address:'130 WEST 45 STREET'},
    {latitude:'40.7598', longitude:'-73.9838', complaint_type:'Rodent', incident_address:'110 WEST 45 STREET'}
  ];
  const window = newApp(() => async (url) => {
    const u = decodeURIComponent(String(url).replace(/\+/g, ' '));
    if(u.includes('erm2-nwe9') && u.includes('latitude between')) return { ok:true, status:200, json: async () => block };
    if(u.includes('39hk-dx4f')) return { ok:true, status:200, json: async () => [{stop_name:'Times Sq-42 St', daytime_routes:'N Q R W 1 2 3 7', gtfs_latitude:'40.7559', gtfs_longitude:'-73.9871', complex_id:'611'}] };
    if(u.includes('wvxf-dwi5') && u.includes('latitude between')) return { ok:true, status:200, json: async () => [{latitude:'40.7602', longitude:'-73.9846', housenumber:'130', streetname:'WEST 45 STREET', n:'9'}, {latitude:'40.7599', longitude:'-73.9836', housenumber:'110', streetname:'WEST 45 STREET', n:'3'}] };
    if(u.includes('wvxf-dwi5')) return { ok:true, status:200, json: async () => [{latitude:'40.7600', longitude:'-73.9842', violationstatus:'Open', novissueddate:'2024-01-01'}] };
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  for(let i=0;i<50;i++){ await wait(100); if(doc.querySelector('#sec-blockmap .bm-total')) break; }
  check('block map counts the nearby 311 calls', /\b4\b/.test(doc.querySelector('#sec-blockmap .bm-total')?.textContent || ''));
  const cats = [...doc.querySelectorAll('#sec-blockmap .bm-cat')].map(b => b.dataset.cat);
  check('calls are grouped into noise, heat and pests', ['noise','heat','pests'].every(c => cats.includes(c)));
  check('nearby open HPD violations are summed by building', /2 buildings[\s\S]*12/.test(doc.querySelector('#sec-blockmap .bm-cat-hpd')?.textContent || ''));
  check('the busiest address leads the hotspots', doc.querySelector('#sec-blockmap .bm-hot li span')?.textContent === '125 WEST 45 STREET');
  for(let i=0;i<30;i++){ await wait(100); if(doc.querySelector('#sec-transit .sub-bullet')) break; }
  check('nearest station routes render as colored bullets', doc.querySelectorAll('#sec-transit .sub-bullet').length === 8);
  doc.querySelector('#sec-blockmap .bm-cat[data-cat="noise"]').click();
  check('clicking a category toggles it off', doc.querySelector('#sec-blockmap .bm-cat[data-cat="noise"]').classList.contains('off'));
  window.close();
}

async function testMultiNeighborhoodCheckboxes(){
  console.log('\nFind Listings: multi-neighborhood checkbox dropdown');
  const window = newApp(() => async () => ({ ok:true, status:200, json: async () => [] }));
  await wait(200);
  const doc = window.document;
  doc.querySelector('[data-tab="listings"]').click();
  const btn = doc.getElementById('lsLocationBtn');
  const panel = doc.getElementById('lsLocationPanel');
  btn.click();
  const boxes = panel.querySelectorAll('input[type=checkbox]');
  boxes[0].checked = true;
  boxes[0].dispatchEvent(new window.Event('change', {bubbles:true}));
  boxes[1].checked = true;
  boxes[1].dispatchEvent(new window.Event('change', {bubbles:true}));
  check('button label reflects 2 selections', btn.textContent.includes('2 neighborhoods'));
  check('2 chips rendered', doc.querySelectorAll('#lsLocationChips .ls-location-chip').length === 2);
  doc.getElementById('lsClearBtn').click();
  check('Clear resets to zero selections', doc.querySelectorAll('#lsLocationPanel input:checked').length === 0);

  const search = doc.getElementById('lsLocationSearch');
  const type = v => { search.value = v; search.dispatchEvent(new window.Event('input', {bubbles:true})); };
  const press = key => search.dispatchEvent(new window.KeyboardEvent('keydown', {key, bubbles:true, cancelable:true}));
  const shown = () => Array.from(panel.querySelectorAll('label:not([hidden])'));
  const picked = () => Array.from(panel.querySelectorAll('input:checked')).map(i => i.value);
  type('st george');
  check('typing narrows the list, ignoring punctuation', shown().length === 1 && shown()[0].textContent.includes('St. George'));
  press('Enter');
  check('Enter checks the match', picked().join() === 'St. George');
  type('harlem');
  press('Enter');
  check('a name starting with the text wins, and earlier picks stay', picked().includes('Harlem') && picked().includes('St. George') && picked().length === 2);
  press('Enter');
  check('Enter again unchecks it', picked().join() === 'St. George');
  type('zzzz');
  press('Enter');
  check('no match shows a message and checks nothing', !doc.getElementById('lsLocationEmpty').hidden && picked().length === 1);
  press('Escape');
  check('Escape closes the panel and resets the filter', panel.hidden && search.value === '' && shown().length > 100 && picked().length === 1);
  window.close();
}

async function testRetryButton(){
  console.log('\nCheck an Address: failed dataset section can be retried');
  let calls = 0;
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('wvxf-dwi5')){
      calls++;
      if(calls === 1) throw new TypeError('Failed to fetch');
      return { ok:true, status:200, json: async () => [{novissueddate:'2024-01-01', violationstatus:'Open', class:'B'}] };
    }
    return { ok:true, status:200, json: async () => [] };
  });
  await wait(200);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '123';
  doc.getElementById('streetName').value = 'West 45 Street';
  doc.getElementById('borough').value = 'MANHATTAN';
  doc.getElementById('searchBtn').click();
  let sec;
  for(let i=0;i<50;i++){ await wait(100); sec = doc.getElementById('sec-violations'); if(sec && !sec.querySelector('.loading')) break; }
  const retryBtn = sec.querySelector('[data-retry-key="violations"]');
  check('retry button appears on failure', !!retryBtn);
  retryBtn?.click();
  for(let i=0;i<50;i++){ await wait(100); sec = doc.getElementById('sec-violations'); if(sec && !sec.querySelector('.loading')) break; }
  check('retry succeeds and renders the case-file view', sec.querySelector('.body').innerHTML.includes('case-file'));
}

// js/app/ is split into plain scripts that share one global scope, so a file left out
// of index.html, or a load-time error in any of them, breaks the whole page.
async function testAppScriptsLoad(){
  console.log('\nApp scripts load');
  const onDisk = readdirSync(join(__dirname, '..', 'js', 'app')).filter(f => f.endsWith('.js')).sort();
  check('index.html loads every js/app file', JSON.stringify(appFiles.map(f => f.split('/').pop()).sort()) === JSON.stringify(onDisk));
  const errors = [];
  const { VirtualConsole } = await import('jsdom');
  const vc = new VirtualConsole();
  vc.on('jsdomError', e => errors.push(String(e && (e.detail || e.message || e))));
  const dom = new JSDOM(html, {
    url: 'http://localhost/index.html', runScripts: 'dangerously', pretendToBeVisual: true, virtualConsole: vc,
    beforeParse(window){
      window.fetch = () => Promise.reject(new Error('offline'));
      // A desktop mouse, so any pointer-only handlers get wired up.
      window.matchMedia = q => ({matches: q === '(pointer: fine)', addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}});
    }
  });
  await wait(50);
  check('no script errors on load', errors.length === 0 || (console.error(errors.join('\n')), false));
  check('Scout hooks are exposed', typeof dom.window.__nyc?.buildingSummary === 'function');
  // The pointer leaving the window fires mouseleave with the document as target.
  // A handler once called closest() on it and threw.
  dom.window.document.dispatchEvent(new dom.window.MouseEvent('mouseleave'));
  await wait(10);
  check('mouse leaving the window throws no error', errors.length === 0 || (console.error(errors.join('\n')), false));
  dom.window.close();
}

async function testBuildingAlerts(){
  console.log('\nWatchlist: building alerts turn on, send street spellings, show alerts');
  const posts = [];
  const token = 'a'.repeat(32);
  const alert = {at:'2030-01-02T00:00:00Z', building:'x', label:'350 5th Avenue, Manhattan',
    violations:[{id:'1', cls:'C', date:'2030-01-01', text:'Rodents <b>', apt:'4B'}], complaints:[{id:'9', date:'2030-01-01', apt:'', problems:['HEAT/HOT WATER: ENTIRE BUILDING']}]};
  const window = newApp(() => async (url, opts) => {
    const u = String(url);
    if(u.startsWith('/api/building-alerts')){
      if(opts && opts.method === 'POST'){
        posts.push(JSON.parse(opts.body));
        return { ok:true, status:200, json: async () => ({token, configured:true, emailAvailable:false, buildings:1, alerts:[]}) };
      }
      if(u.includes('token=')) return { ok:true, status:200, json: async () => ({configured:true, emailAvailable:false, buildings:1, alerts:[alert]}) };
      return { ok:true, status:200, json: async () => ({configured:true, emailAvailable:false}) };
    }
    return { ok:true, status:200, json: async () => [] };
  });
  window.localStorage.setItem('nycAptWatchlist', JSON.stringify([{id:'MANHATTAN|350|5 AVENUE', houseNumber:'350', street:'5th Avenue', borough:'MANHATTAN',
    grade:null, score:null, openViolations:0, evictions:0, bedbugs:false, savedAt:new Date().toISOString(), checkedAt:new Date().toISOString()}]));
  await wait(200);
  const doc = window.document;
  doc.querySelector('[data-tab="watchlist"]').click();
  await wait(100);
  const form = doc.getElementById('alertsOnForm');
  check('alerts card offers "Turn on alerts"', !!form);
  check('says email is not set up when the server has no email provider', /not set up/.test(doc.getElementById('alertsContainer').textContent));
  form.dispatchEvent(new window.Event('submit', {bubbles:true, cancelable:true}));
  await wait(100);
  const b = posts[0] && posts[0].buildings[0];
  check('turning on sends the watched building', b && b.house === '350' && b.boro === 'MANHATTAN');
  check('sends 5, 5TH and FIFTH spellings', b && ['5 AVENUE','5TH AVENUE','FIFTH AVENUE'].every(f => b.forms.includes(f)));
  check('device token is stored', JSON.parse(window.localStorage.getItem('nycAptAlerts') || '{}').token === token);
  check('card shows alerts are on', !!doc.getElementById('alertsOffBtn'));

  // A later visit: the server has found something new since this device last looked.
  window.localStorage.setItem('nycAptAlerts', JSON.stringify({token, seenAt:'2030-01-01T00:00:00Z'}));
  await window.eval('refreshAlerts()');
  check('new alerts put a count on the Watchlist tab', doc.querySelector('[data-tab="watchlist"] .alert-dot')?.textContent === '1');
  window.eval('renderAlertsPanel()');
  const html = doc.getElementById('alertsContainer').innerHTML;
  check('alert lists the violation and the complaint', html.includes('Rodents &lt;b&gt;') && html.includes('HEAT/HOT WATER'));
  check('viewing the alerts clears the tab count', !doc.querySelector('[data-tab="watchlist"] .alert-dot'));
}

async function testTabKeyboardNavigation(){
  console.log('\nTabs: arrow keys and ARIA wiring');
  const window = newApp(() => async () => ({ ok:true, status:200, json: async () => [] }));
  await wait(100);
  const doc = window.document;
  const tabs = [...doc.querySelectorAll('[role="tab"]')];
  check('every tab controls an existing tabpanel', tabs.length > 0 && tabs.every(t => {
    const panel = doc.getElementById(t.getAttribute('aria-controls'));
    return panel && panel.getAttribute('role') === 'tabpanel' && panel.getAttribute('aria-labelledby') === t.id;
  }));
  check('only the selected tab is in the Tab order', tabs.filter(t => t.tabIndex === 0).length === 1 && tabs[0].tabIndex === 0);
  const key = k => doc.activeElement.dispatchEvent(new window.KeyboardEvent('keydown', {key:k, bubbles:true}));
  tabs[0].focus();
  key('ArrowRight');
  check('ArrowRight selects and focuses the next tab', doc.activeElement === tabs[1] && tabs[1].getAttribute('aria-selected') === 'true'
    && doc.getElementById(tabs[1].getAttribute('aria-controls')).classList.contains('active'));
  key('End');
  check('End jumps to the last tab', doc.activeElement === tabs[tabs.length - 1] && tabs[tabs.length - 1].tabIndex === 0 && tabs[0].tabIndex === -1);
  key('ArrowRight');
  check('ArrowRight wraps from the last tab to the first', doc.activeElement === tabs[0]);
  key('ArrowLeft');
  check('ArrowLeft wraps from the first tab to the last', doc.activeElement === tabs[tabs.length - 1]);
  key('Home');
  check('Home jumps to the first tab', doc.activeElement === tabs[0] && tabs[0].getAttribute('aria-selected') === 'true');
  key('End');
  doc.getElementById('skipLink').click();
  check('Skip to content focuses the open tab panel', doc.activeElement === doc.getElementById(tabs[tabs.length - 1].getAttribute('aria-controls')));
  window.close();
}

// Decoded request URL, so tests can match Socrata params like $group=nta.
const decoded = url => decodeURIComponent(String(url)).replace(/\+/g, ' ');
const json = body => ({ ok:true, status:200, json: async () => body });
async function until(cond, ms = 3000){
  for(let t = 0; t < ms; t += 25){ if(cond()) return true; await wait(25); }
  return false;
}

async function testScoutFlow(){
  console.log('\nScout: listings, filters, summaries, save and report');
  const listings = [
    {address:'2645 Broadway', unit:'3SW', neighborhood:'Upper West Side', beds:'1BR', price:3095, netEffective:2997, cats:'Yes', washerDryer:'', score:0.6, dateFound:'Dec 13, 2026', link:'https://streeteasy.com/building/x/3sw', daysOnMarket:5},
    {address:'65 West 106th Street', unit:'2', neighborhood:'Manhattan Valley', beds:'2BR', price:3800, cats:'', washerDryer:'Yes', score:0.9, dateFound:'Dec 13, 2026', link:null},
    {address:'Corner lot', neighborhood:'Harlem', beds:'Studio', price:2100, score:0.1, dateFound:'Dec 13, 2026'}
  ];
  let scoutCalls = 0;
  const window = newApp(() => async (url) => {
    const u = decoded(url);
    if(u.startsWith('/api/scout')){ scoutCalls++; return json(listings); }
    if(u.includes('wvxf-dwi5') && u.includes('$group=class')) return json([{class:'C', n:'2'}, {class:'B', n:'1'}]);
    if(u.includes('ygpa-z7cr') && u.includes('count(distinct')) return json([{n:'4'}]);
    return json([]);
  }, {
    scripts: ['js/scout.js'],
    beforeParse(w){
      w.scrollTo = () => {}; // runReport scrolls to the top; jsdom only logs "not implemented"
      // jsdom has no IntersectionObserver: report every card as visible at once.
      w.IntersectionObserver = class { constructor(cb){ this.cb = cb; } observe(el){ this.cb([{isIntersecting:true, target:el}]); } unobserve(){} disconnect(){} };
    }
  });
  await wait(100);
  const doc = window.document;
  check('Scout does not load before its tab is opened', scoutCalls === 0);
  doc.querySelector('[data-tab="scout"]').click();
  await until(() => doc.querySelectorAll('#scoutList .aff-project').length === 3);
  const names = () => [...doc.querySelectorAll('#scoutList .ap-name')].map(n => n.textContent);
  check('all three listings render, best score first', names().length === 3 && names()[0].startsWith('65 West 106th Street'));
  check('count line says how many and from when', doc.getElementById('scoutCount').textContent === '3 of 3 listings from Dec 13, 2026');
  check('neighborhood filter is filled from the listings', doc.querySelectorAll('#scoutHood option').length === 4);
  check('net effective rent is shown next to the asking rent', doc.querySelector('#scoutList').textContent.includes('net $2,997'));
  check('a listing without a street number gets no report or save button',
    ![...doc.querySelectorAll('#scoutList .aff-project')].find(c => c.textContent.includes('Corner lot')).querySelector('button'));

  await until(() => doc.querySelector('.scout-summary')?.textContent.includes('open violation'));
  check('building summary shows open violations, hazardous ones and complaints',
    doc.querySelector('.scout-summary').textContent === '3 open violations (2 hazardous) · 4 complaints in the past year');

  doc.getElementById('scoutCats').checked = true;
  doc.getElementById('scoutCats').dispatchEvent(new window.Event('change'));
  check('Cats OK filter keeps only cat-friendly listings', names().length === 1 && names()[0].startsWith('2645 Broadway'));
  doc.getElementById('scoutCats').checked = false;
  doc.getElementById('scoutCats').dispatchEvent(new window.Event('change'));
  doc.getElementById('scoutMax').value = '3000';
  doc.getElementById('scoutMax').dispatchEvent(new window.Event('input'));
  check('max rent filters on net effective rent', names().length === 2 && !names().some(n => n.startsWith('65 West')));
  doc.getElementById('scoutMax').value = '1000';
  doc.getElementById('scoutMax').dispatchEvent(new window.Event('input'));
  check('no matches shows a plain message', doc.getElementById('scoutList').textContent.includes('No listings match these filters.'));
  doc.getElementById('scoutMax').value = '';
  doc.getElementById('scoutMax').dispatchEvent(new window.Event('input'));

  const saveBtn = [...doc.querySelectorAll('.scout-save')].find(b => b.dataset.house === '2645');
  saveBtn.click();
  await until(() => [...doc.querySelectorAll('.scout-save')].find(b => b.dataset.house === '2645')?.textContent === '✓ In Watchlist');
  const saved = JSON.parse(window.localStorage.getItem('nycAptWatchlist') || '[]');
  check('Save to Watchlist stores the building with rent and listing link',
    saved.length === 1 && saved[0].houseNumber === '2645' && saved[0].rent === 3095 && saved[0].listingUrl === listings[0].link);
  check('the saved card switches to "In Watchlist" and is disabled',
    [...doc.querySelectorAll('.scout-save')].find(b => b.dataset.house === '2645').disabled);
  check('Watchlist tab count goes up', doc.getElementById('watchlistCount').textContent === '(1)');

  doc.querySelector('.scout-report[data-house="65"]').click();
  check('Building report opens the Check tab', doc.getElementById('tab-check').classList.contains('active'));
  check('and fills the address form', doc.getElementById('houseNumber').value === '65'
    && doc.getElementById('streetName').value === 'West 106th Street' && doc.getElementById('borough').value === 'MANHATTAN');
  window.close();

  // A sheet that is not shared publicly makes /api/scout fail.
  const broken = newApp(() => async (url) => String(url).startsWith('/api/scout') ? {ok:false, status:500, json: async () => ({})} : json([]),
    {scripts: ['js/scout.js'], beforeParse(w){ w.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} }; }});
  await wait(100);
  broken.document.querySelector('[data-tab="scout"]').click();
  await until(() => broken.document.querySelector('#scoutList .err'));
  check('an unavailable sheet shows how to fix it', broken.document.querySelector('#scoutList .err')?.textContent.includes('Anyone with the link can view'));
  broken.close();
}

async function testExploreFlow(){
  console.log('\nExplore a Neighborhood: match, rank and open a building');
  const queries = [];
  let lotQuery = '';
  const window = newApp(() => async (url) => {
    const u = decoded(url);
    if(u.includes('hm78-6dwm')) return json([{boroct2020:'1012100', ntaname:"Hell's Kitchen"}, {boroct2020:'1000100', ntaname:'Inwood'}]);
    if(u.includes('64uk-42ks')){ lotQuery = u; return json([
      {bbl:'1010000001.00000000', address:'500 WEST 52 STREET', unitsres:'50', yearbuilt:'1930'}, // same tax lot as a violation
      {bbl:'1010007501.00000000', address:'410 WEST 46 STREET', unitsres:'40', yearbuilt:'1930'}, // condo lot, same address
      {bbl:'1010000003.00000000', address:'600 WEST 50 STREET', unitsres:'20', yearbuilt:'2020'},
      {bbl:'1010000004.00000000', address:'602 WEST 50 STREET', unitsres:'90', yearbuilt:'0'}
    ]); }
    if(!u.includes('wvxf-dwi5')) return json([]);
    queries.push(u);
    if(u.includes('as classc')) return json([{housenumber:'500', streetname:'WEST 52 STREET', classc:'3'}]);
    if(u.includes('as open')) return json([{housenumber:'500', streetname:'WEST 52 STREET', open:'7'}, {housenumber:'410', streetname:'WEST 46 STREET', open:'1'}]);
    if(u.includes('as total')) return json([
      {housenumber:'500', streetname:'WEST 52 STREET', bbl:'1010000001', total:'40'},
      {housenumber:'410', streetname:'WEST 46 STREET', total:'6'},
      {housenumber:'301', streetname:'WEST 48 STREET', total:'2'}
    ]);
    return json([]);
  });
  await wait(100);
  const doc = window.document;
  doc.querySelector('[data-tab="explore"]').click();
  doc.getElementById('neighborhoodBorough').value = 'MANHATTAN';

  doc.getElementById('neighborhoodInput').value = 'Atlantis';
  doc.getElementById('exploreBtn').click();
  await until(() => doc.querySelector('.nta-suggestion'));
  check('an unknown name lists the borough\'s official neighborhoods', doc.querySelectorAll('.nta-suggestion').length === 35);
  check('and asks the city for nothing', queries.length === 0);

  doc.getElementById('neighborhoodInput').value = 'clinton'; // nickname for Hell's Kitchen
  doc.getElementById('exploreBtn').click();
  await until(() => doc.querySelector('.neighborhood-cols'));
  check('a nickname resolves to the official name', doc.getElementById('exploreResults').textContent.includes("Hell's Kitchen"));
  check('rankings query with an exact nta match, not a LIKE scan', queries.some(q => q.includes("nta='Hell''s Kitchen'")) && !queries.some(q => /like/i.test(q)));
  const cols = doc.querySelectorAll('.neighborhood-cols > div');
  const addrs = col => [...col.querySelectorAll('.building-row .addr')].map(a => a.textContent);
  check('best records list puts the building with no open violations first', addrs(cols[0])[0] === '301 West 48 Street');
  check('most serious list puts Class C violations first', addrs(cols[1])[0] === '500 West 52 Street' && addrs(cols[1]).length === 2);
  check('building count is shown', doc.getElementById('exploreResults').textContent.includes('3 buildings with a violation on record'));
  check('search button is re-enabled', !doc.getElementById('exploreBtn').disabled);

  await until(() => doc.querySelector('#exploreSpotless .building-row'));
  check('buildings with no violations come from property data, by tax lot and address, largest first',
    addrs(doc.getElementById('exploreSpotless')).join() === '602 West 50 Street,600 West 50 Street');
  check('only this neighborhood\'s census tracts are asked for', lotQuery.includes("in('1012100')"));

  const row = cols[1].querySelector('.building-row');
  row.focus();
  row.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  check('Enter on a building row opens it in Check an Address', doc.getElementById('tab-check').classList.contains('active'));
  check('with the address filled in', doc.getElementById('houseNumber').value === '500' && doc.getElementById('streetName').value === 'West 52 Street');
  window.close();
}

async function testWatchlistRecheckAndRemove(){
  console.log('\nWatchlist: stale entries are rechecked, deltas shown and dismissed, rows removed');
  const old = new Date(Date.now() - 7 * 3600 * 1000).toISOString();
  const entry = (house, street, open) => ({id:`MANHATTAN|${house}|${street.toUpperCase()}`, houseNumber:house, street, borough:'MANHATTAN', grade:'B', score:80,
    openViolations:open, evictions:0, bedbugs:false, savedAt:old, checkedAt:old});
  const window = newApp(() => async (url) => {
    const u = decoded(url);
    // Every building now has two open violations.
    if(u.includes('wvxf-dwi5')) return json([{violationstatus:'Open', class:'B'}, {violationstatus:'Open', class:'C'}]);
    return json([]);
  });
  await wait(100);
  window.localStorage.setItem('nycAptWatchlist', JSON.stringify([entry('250', 'West 96 Street', 0), entry('10', 'West 15 Street', 2)]));
  const doc = window.document;
  doc.querySelector('[data-tab="watchlist"]').click();
  check('saved buildings are listed', doc.querySelectorAll('#watchlistContainer tbody tr').length === 2);
  await until(() => doc.querySelector('.cmp-delta'));
  const deltas = [...doc.querySelectorAll('.cmp-delta')];
  check('a building with new violations gets a +2 badge', deltas.length === 1 && deltas[0].textContent.trim() === '+2');
  const list = JSON.parse(window.localStorage.getItem('nycAptWatchlist'));
  check('fresh counts and check time are saved', list[0].openViolations === 2 && list[0].checkedAt !== old && list[0].prevSnapshot.openViolations === 0);
  check('an unchanged building keeps no snapshot', !list[1].prevSnapshot);

  deltas[0].dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  await wait(20);
  check('Enter on the badge dismisses it', !doc.querySelector('.cmp-delta'));

  doc.querySelector('.remove-btn[data-id="MANHATTAN|250|WEST 96 STREET"]').click();
  await wait(20);
  check('remove drops the row', doc.querySelectorAll('#watchlistContainer tbody tr').length === 1);
  check('and the saved entry', JSON.parse(window.localStorage.getItem('nycAptWatchlist')).length === 1);
  check('and updates the tab count', doc.getElementById('watchlistCount').textContent === '(1)');
  window.close();
}

async function testDeepLinkToLazyTab(){
  console.log('\n?tab= deep link opens tabs that load on first click');
  let scoutCalls = 0;
  const window = newApp(() => async (url) => {
    if(String(url).startsWith('/api/scout')){ scoutCalls++; return json([]); }
    return json([]);
  }, {
    url: 'http://localhost/index.html?tab=scout',
    scripts: ['js/scout.js'],
    beforeParse(w){ w.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} }; }
  });
  await until(() => scoutCalls > 0, 1000);
  check('?tab=scout selects the Scout tab', window.document.getElementById('tab-scout').classList.contains('active'));
  check('and loads its listings', scoutCalls === 1);
  window.close();
}

async function testTabGroupsAndScroll(){
  console.log('\nTab groups and scroll position');
  const window = newApp(() => async () => json([]));
  await wait(100);
  const doc = window.document;
  let y = 0;
  Object.defineProperty(window, 'scrollY', {get: () => y});
  window.scrollTo = o => { y = typeof o === 'object' ? o.top : arguments[1] || 0; };
  const shown = () => [...doc.querySelectorAll('.tab-btn.in-group')].map(b => b.dataset.tab).join();
  check('phones start on the Research group', shown() === 'check,nearby,explore');
  doc.querySelector('.tab-group[data-group="tools"]').click();
  check('a group opens its first tab', doc.getElementById('tab-tools').classList.contains('active') && shown() === 'tools,planner');
  doc.querySelector('[data-tab="planner"]').click();
  doc.querySelector('.tab-group[data-group="research"]').click();
  doc.querySelector('.tab-group[data-group="tools"]').click();
  check('and later the tab last used in it', doc.getElementById('tab-planner').classList.contains('active'));
  y = 900;
  doc.querySelector('[data-tab="nearby"]').click();
  check('a tab opened for the first time starts at its top', y === 0);
  doc.querySelector('[data-tab="planner"]').click();
  check('going back returns to the same place', y === 900);
  window.close();
}

async function testAddressAutocompleteAria(){
  console.log('\nAddress autocomplete: combobox ARIA and keyboard pick');
  const window = newApp(() => async (url) => {
    if(String(url).includes('geosearch')) return json({features:[
      {properties:{label:'250 West 96 Street, Manhattan', layer:'address', housenumber:'250', street:'West 96 Street', borough:'Manhattan'}},
      {properties:{label:'250 West 97 Street, Manhattan', layer:'address', housenumber:'250', street:'West 97 Street', borough:'Manhattan'}}
    ]});
    return json([]);
  });
  await wait(100);
  const doc = window.document;
  const input = doc.getElementById('ueInput');
  check('input is a combobox tied to its list', input.getAttribute('role') === 'combobox'
    && doc.getElementById(input.getAttribute('aria-controls'))?.getAttribute('role') === 'listbox');
  input.focus();
  input.value = '250 west 9';
  input.dispatchEvent(new window.Event('input'));
  await until(() => input.getAttribute('aria-expanded') === 'true');
  check('suggestions open and are announced as options', doc.querySelectorAll('[role="option"]').length === 2);
  const key = k => input.dispatchEvent(new window.KeyboardEvent('keydown', {key:k, bubbles:true}));
  key('ArrowDown'); key('ArrowDown');
  const active = doc.getElementById(input.getAttribute('aria-activedescendant'));
  check('arrow keys move the active option', active?.textContent.includes('97 Street') && active.getAttribute('aria-selected') === 'true');
  key('Enter');
  check('Enter picks it and fills the form', doc.getElementById('streetName').value === 'West 97 Street' && input.getAttribute('aria-expanded') === 'false');
  window.close();
}

// The one box fills the address fields itself, so the first Enter must search.
async function testSmartAddressBox(){
  console.log('\nCheck an Address: one box takes an address or a link');
  const window = newApp(() => async (url) => String(url).includes('geosearch') ? json({features:[
    {properties:{label:"3440 B'WAY, New York, NY, USA", layer:'address', housenumber:'3440', street:"B'WAY", borough:'Manhattan'}},
    {properties:{label:'3440 BROADWAY, New York, NY, USA', layer:'address', housenumber:'3440', street:'BROADWAY', borough:'Manhattan'}}
  ]}) : json([]));
  await wait(100);
  const doc = window.document, box = doc.getElementById('ueInput'), details = doc.getElementById('addrDetails');
  const parse = window.eval('parseInput');
  const parsed = t => { const g = parse(t); return `${g.houseNumber}|${g.street}|${g.borough}`; };
  check('a full mailing address gives its borough', parsed('100 Sterling Place, Brooklyn, NY 11217, USA') === '100|Sterling Place|BROOKLYN');
  check('New York, NY, USA is Manhattan', parsed('3440 Broadway, New York, NY, USA') === '3440|Broadway|MANHATTAN');
  check('the apartment is dropped', parsed('241 West 113th Street Apt 4B, Manhattan') === '241|West 113th Street|MANHATTAN');
  check('a street named after a borough keeps its name', parsed('200 New York Avenue, Brooklyn') === '200|New York Avenue|BROOKLYN');
  const strip = window.eval('stripUnitSuffix');
  check('Sterling and Steinway are not read as suite numbers', strip('31 Steinway Street, Queens') === '31 Steinway Street, Queens' && strip('5 Main Street Unit 12') === '5 Main Street');

  const tokens = t => window.eval('streetTokens')(t).join(' ');
  check('suggestion spellings turn into the city ones', tokens("B'WAY") === 'BROADWAY' && tokens('GD CONCOURSE') === 'GRAND CONCOURSE' && tokens("ST MARK'S PLACE") === 'ST MARKS PLACE');
  let asked = '';
  const realFetch = window.fetch;
  window.fetch = async url => { asked = String(url); return json({features:[{geometry:{coordinates:[-73.97, 40.75]}, properties:{label:'x'}}]}); };
  const geocode = window.eval('geocodeAddress');
  await geocode('Grand Central');
  check('a place name is looked up by name', asked.includes('/v2/autocomplete?'));
  await geocode('350 5th Avenue');
  check('a street address uses the address search', asked.includes('/v2/search?'));
  window.fetch = realFetch;

  box.focus();
  box.value = '3440 broadway';
  box.dispatchEvent(new window.Event('input'));
  await until(() => box.getAttribute('aria-expanded') === 'true');
  const options = [...doc.querySelectorAll('[role="option"]')];
  check('one building is suggested once, in the city spelling', options.length === 1 && options[0].textContent.includes('BROADWAY'));

  const enter = () => box.dispatchEvent(new window.KeyboardEvent('keydown', {key:'Enter', bubbles:true}));
  box.value = '3440 Broadway';
  enter();
  check('a missing borough opens the fields and asks for it', details.open && !!doc.getElementById('borough-error'));
  box.value = 'https://streeteasy.com/listing/nothing';
  enter();
  check('a link with no address says so', !!doc.getElementById('houseNumber-error') && doc.getElementById('houseNumber').value === '');
  box.value = '3440 Broadway, Manhattan';
  enter();
  check('the first Enter runs the search', doc.querySelector('.hero-title')?.textContent === '3440 Broadway.');
  await until(() => !doc.getElementById('searchBtn').disabled);
  doc.getElementById('houseNumber').value = '3450';
  doc.getElementById('searchBtn').click();
  check('a corrected field is searched, not the old text', doc.querySelector('.hero-title').textContent === '3450 Broadway.' && box.value === '3450 Broadway, Manhattan');
  await until(() => !doc.getElementById('searchBtn').disabled);
  doc.getElementById('clearBtn').click();
  doc.getElementById('searchBtn').click();
  check('an empty form points at the box', !!doc.getElementById('ueInput-error'));
  window.close();
}

async function testAllClear(){
  console.log('\nReport: sections with nothing on file fold into one list');
  let records = true;
  const window = newApp(() => async (url) => {
    const u = String(url);
    if(u.includes('wvxf-dwi5') && records) return json([{violationid:'1', violationstatus:'Open', class:'B', novissueddate:'2024-01-01'}]);
    if(u.includes('6z8x-wfk4')) return {ok:false, status:500, json: async () => ({})}; // evictions
    return json([]);
  });
  await wait(100);
  const doc = window.document, card = () => doc.getElementById('sec-clear');
  const run = async house => {
    doc.getElementById('houseNumber').value = house;
    doc.getElementById('streetName').value = 'West 96 Street';
    doc.getElementById('borough').value = 'MANHATTAN';
    doc.getElementById('searchBtn').click();
    await until(() => !doc.getElementById('searchBtn').disabled, 1000);
  };
  await run('250');
  const listed = () => [...doc.querySelectorAll('.clear-list span')].map(s => s.textContent);
  check('empty record types are listed once and their cards hidden', listed().includes('Bedbug Filings') && doc.getElementById('sec-bedbugs').hidden && card().textContent.includes('Clear on These'));
  check('a section with records keeps its card', !doc.getElementById('sec-violations').hidden && !listed().includes('HPD Housing Code Violations'));
  check('a section that failed to load is not called clear', !doc.getElementById('sec-evictions').hidden && !listed().some(l => /Eviction/.test(l)));
  check('no permits on file is not listed as good news', !listed().some(l => /Permit|Filings$/.test(l) && !/Bedbug/.test(l)) && card().textContent.includes('Also nothing on file'));
  check('a building with other problems is not headed All Clear', !card().textContent.includes('All Clear'));
  records = false;
  await run('252');
  check('an address with no records at all is not called clear', card().textContent.includes('Nothing on File') && card().textContent.includes('spelled differently'));
  window.close();
}

async function testScoutSortAndMap(){
  console.log('\nScout: sorting, clean buildings, RentHop-only and commute');
  const L = (address, price, days, score, flag = '') => ({address, unit:'1', neighborhood:'Chelsea', beds:'1BR', price, netEffective:price, score, daysOnMarket:days, flag, dateFound:'Dec 28, 2026'});
  const listings = [L('10 West 20th Street', 3500, '9', 50), L('20 West 21st Street', 3000, '4', 40), L('30 West 22nd Street', 4000, '0', 30, 'RentHop only: verify'), L('40 West 23rd Street', 3600, '', 20)];
  const lats = {10: 40.80, 20: 40.76, 30: 40.751, 40: null};
  const geocoded = [];
  const window = newApp(() => async (url) => {
    const u = decoded(url);
    if(u.startsWith('/api/scout')) return json(listings);
    if(u.includes('geosearch')){
      const house = /text=(\d+)/.exec(u)[1];
      geocoded.push(house);
      return json({features:[{geometry:{coordinates:[-73.99, lats[house] || 40.7]}, properties:{label:'x', housenumber: lats[house] ? house : '999'}}]});
    }
    if(u.includes('wvxf-dwi5') && u.includes('$group=class')){
      if(u.includes("housenumber='30'")) return {ok:false, status:400, json: async () => ({})};
      return json(u.includes("housenumber='20'") ? [{class:'C', n:'2'}] : []);
    }
    return json([]);
  }, {scripts: ['js/scout.js'], beforeParse(w){
    w.localStorage.setItem('nycAptCommuteAnchor', JSON.stringify({address:'Work', lat:40.75, lon:-73.99}));
    w.IntersectionObserver = class { observe(){} unobserve(){} disconnect(){} };
  }});
  await wait(100);
  const doc = window.document, $ = id => doc.getElementById(id);
  doc.querySelector('[data-tab="scout"]').click();
  await until(() => doc.querySelectorAll('#scoutList .aff-project').length === 4);
  const houses = () => [...doc.querySelectorAll('#scoutList .ap-name')].map(n => n.textContent.split(' ')[0]).join();
  const pick = (id, value) => { if(typeof value === 'boolean') $(id).checked = value; else $(id).value = value; $(id).dispatchEvent(new window.Event('change')); };
  pick('scoutSort', 'rent');
  check('lowest rent first', houses() === '20,10,40,30');
  pick('scoutSort', 'new');
  check('newest first, unknown age last', houses() === '30,20,10,40');
  pick('scoutSort', 'deal');
  check('most below typical first', houses().startsWith('20,10'));
  check('nothing is geocoded until the map or commute sort needs it', geocoded.length === 0);
  pick('scoutSort', 'commute');
  await until(() => $('scoutNote').textContent === '' && houses() === '30,20,10,40');
  check('shortest commute first, unknown address last', houses() === '30,20,10,40');
  check('cards show the commute', doc.querySelector('.scout-commute').textContent.includes('min'));
  pick('scoutSort', 'score');
  pick('scoutVerified', true);
  check('RentHop-only listings can be hidden', houses() === '10,20,40');
  pick('scoutVerified', false);
  pick('scoutClean', true);
  await until(() => houses() === '10,40' && !/Checking/.test($('scoutNote').textContent));
  check('No open violations keeps only buildings that were checked and clean', houses() === '10,40');
  check('and says one could not be checked', $('scoutNote').textContent.includes("1 couldn't be checked"));
  window.close();
}

async function testInlineFormErrors(){
  console.log('\nForms: inline errors instead of alert() pop-ups');
  const window = newApp(() => async () => json([]));
  let alerts = 0;
  window.alert = () => { alerts++; };
  await wait(100);
  const doc = window.document;
  doc.getElementById('houseNumber').value = '';
  doc.getElementById('streetName').value = 'West 96 Street';
  doc.getElementById('searchBtn').click();
  const house = doc.getElementById('houseNumber');
  check('a missing house number shows an inline error, not a pop-up', alerts === 0
    && doc.getElementById('houseNumber-error')?.getAttribute('role') === 'alert');
  check('the field is marked invalid, described by the error and focused', house.getAttribute('aria-invalid') === 'true'
    && house.getAttribute('aria-describedby') === 'houseNumber-error' && doc.activeElement === house);
  house.value = '250';
  house.dispatchEvent(new window.Event('input'));
  check('typing clears the error', !doc.getElementById('houseNumber-error') && !house.hasAttribute('aria-invalid'));
  doc.querySelector('[data-tab="explore"]').click();
  doc.getElementById('neighborhoodInput').value = '';
  doc.getElementById('exploreBtn').click();
  check('Explore shows the same inline error', alerts === 0 && !!doc.getElementById('neighborhoodInput-error'));
  window.close();
}

(async () => {
  await testAppScriptsLoad();
  await testAddressMatching();
  await testDobYearFilter();
  await testGlobalYearFilter();
  await testMultiNeighborhoodCheckboxes();
  await testRetryButton();
  testBaseMap();
  await testWatchlistListingScraper();
  await testBuildingAlerts();
  await testWatchlistCommute();
  await testBlockMap();
  await testStationsRetry();
  await testWatchlistCompareGrid();
  await testNearbyFetchesOnlySelectedCategories();
  await testNearbyShowsProxyResults();
  await testNearbyProxyErrorMessage();
  await testNearbyStripsUnitSuffixBeforeGeocoding();
  await testNearbyAbortMessage();
  await testTabKeyboardNavigation();
  await testScoutFlow();
  await testExploreFlow();
  await testTabGroupsAndScroll();
  await testWatchlistRecheckAndRemove();
  await testDeepLinkToLazyTab();
  await testAddressAutocompleteAria();
  await testInlineFormErrors();
  await testSmartAddressBox();
  await testAllClear();
  await testScoutSortAndMap();

  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('Smoke test crashed:', e); process.exit(1); });
