#!/usr/bin/env node
// Find Listings links, saved listings, rent increase checker, lease scanner, What's Nearby
// distances and the Layout Planner's rooms. Loads the real page in jsdom, no network.
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const indexHtml = readFileSync(join(root, 'index.html'), 'utf8');
const appFiles = [...indexHtml.matchAll(/<script src="\/(js\/app\/[^"?]+)[^"]*"[^>]*><\/script>/g)].map(m => m[1]);
const inline = files => files
  .map(f => `<script>${readFileSync(join(root, f), 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`).join('\n');
const html = indexHtml
  .replace(/<script src="\/js\/[^"]*"[^>]*><\/script>/g, '')
  .replace('</body>', () => `${inline([...appFiles, 'js/planner-engine.js', 'js/planner.js'])}</body>`);

let pass = 0, fail = 0;
const check = (name, cond) => { if(cond){ pass++; console.log(`  ok - ${name}`); } else { fail++; console.error(`  FAIL - ${name}`); } };

const queries = [];
let elements = [];
let proxyDown = false, mirrors = {}; // mirror host to its JSON answer; missing ones refuse
const window = new JSDOM(html, {
  url: 'http://localhost/index.html', runScripts: 'dangerously', pretendToBeVisual: true,
  beforeParse(w){
    w.fetch = async url => {
      const u = new URL(String(url), 'http://localhost');
      if(u.hostname.startsWith('overpass.')){
        if(!mirrors[u.hostname]) throw new TypeError('Failed to fetch');
        return {ok:true, status:200, json: async () => mirrors[u.hostname]};
      }
      if(u.pathname === '/api/overpass'){
        if(proxyDown) return {ok:false, status:502, json: async () => ({detail:'fetch failed'})};
        queries.push(u.searchParams.get('query'));
        return {ok:true, status:200, json: async () => ({elements})};
      }
      return {ok:true, status:200, json: async () => []};
    };
    w.matchMedia = () => ({matches:false, addListener(){}, removeListener(){}, addEventListener(){}, removeEventListener(){}});
  }
}).window;
const doc = window.document;
const get = name => window.eval(name);
const fire = (el, type) => el.dispatchEvent(new window.Event(type, {bubbles:true}));
const setValue = (sel, value, type = 'change') => {
  const el = typeof sel === 'string' ? doc.querySelector(sel) : sel;
  el.value = value; fire(el, type);
};

function testListingLinks(){
  console.log('\nFind Listings: links in the forms each site accepts (checked on the sites Dec 28 2026)');
  const links = f => Object.fromEntries(get('buildListingSearchLinks')(
    {location:'', borough:'', minRent:'', maxRent:'', beds:'', baths:'', pets:'', listedWithin:'0', sort:'default', ...f}).map(l => [l.site, l]));
  const url = (site, f) => links(f)[site].url;
  const hk = {location:'Hell’s Kitchen', borough:'MANHATTAN', minRent:'2000', maxRent:'4000', beds:'1', baths:'2', sort:'newest'};
  check('StreetEasy: neighborhood, price, beds, baths, sort',
    url('StreetEasy', hk) === 'https://streeteasy.com/for-rent/hells-kitchen/price:2000-4000%7Cbeds:1%7Cbaths%3E=2?sort_by=listed_desc');
  check('StreetEasy: 4+ bedrooms includes larger ones', url('StreetEasy', {borough:'QUEENS', beds:'4'}).endsWith('/queens/beds%3E=4'));
  check('StreetEasy: Bay Terrace is the Queens one', url('StreetEasy', {location:'Bay Terrace', borough:'QUEENS'}).endsWith('/bay-terrace-queens'));
  const cp = links({location:'Clason Point', borough:'BRONX'});
  check('a neighborhood a site has no page for falls back to the borough and says so',
    cp.StreetEasy.url.endsWith('/for-rent/bronx') && !cp.StreetEasy.encoded.includes('location') && cp.Zillow.encoded.includes('location'));
  check('OpenIgloo: path filters, with its own name for the Bronx',
    url('OpenIgloo', {location:'Riverdale', borough:'BRONX', maxRent:'3500', beds:'0'}) === 'https://www.openigloo.com/listings/borough:the-bronx%7Cnbr:riverdale%7Cprice:-3500%7Cbedrooms:0');
  check('Apartments.com: one hyphenated segment',
    url('Apartments.com', {borough:'BROOKLYN', minRent:'2000', maxRent:'3500', beds:'1'}) === 'https://www.apartments.com/brooklyn-ny/1-bedrooms-2000-to-3500/'
    && url('Apartments.com', {borough:'STATEN ISLAND', maxRent:'9000', beds:'4', baths:'2'}) === 'https://www.apartments.com/staten-island-ny/min-4-bedrooms-2-bathrooms-under-9000/');
  check('PadMapper: forms that do not fall back to San Francisco',
    url('PadMapper', {borough:'QUEENS', minRent:'2000', maxRent:'3500', beds:'2'}) === 'https://www.padmapper.com/apartments/queens-ny/2-beds/price-2000,3500'
    && url('PadMapper', {borough:'BRONX', minRent:'2000'}) === 'https://www.padmapper.com/apartments/the-bronx-ny/over-2000'
    && url('PadMapper', {borough:'MANHATTAN', maxRent:'3500', beds:'0', pets:'any'}) === 'https://www.padmapper.com/apartments/manhattan-ny/studios/under-3500/pet-friendly');
  const rh = new URL(url('RentHop', {location:'Times Square', borough:'MANHATTAN', maxRent:'3500', beds:'2', pets:'cats'}));
  check('RentHop: area, beds and pets', rh.pathname === '/search' && rh.searchParams.get('areas') === 'theater-district-new-york-ny'
    && rh.searchParams.get('bedrooms[]') === '2' && rh.searchParams.get('features[]') === 'Cats Allowed');
  const zw = new URL(url('Zillow', hk));
  const state = JSON.parse(zw.searchParams.get('searchQueryState')).filterState;
  check('Zillow: Manhattan neighborhood page with filters', zw.pathname === '/hells-kitchen-new-york-ny/rentals/'
    && state.mp.max === 4000 && state.beds.max === 1 && state.baths.min === 2 && state.sort.value === 'days');
  check('Zillow: borough page', new URL(url('Zillow', {borough:'MANHATTAN'})).pathname === '/manhattan-ny/rentals/');

  setValue('#lsBorough', 'QUEENS');
  const astoria = doc.querySelector('#lsLocationList input[value="Astoria"]');
  astoria.checked = true; fire(astoria, 'change');
  doc.getElementById('lsSearchBtn').click();
  const card = site => [...doc.querySelectorAll('#lsSearchResults a.ls-link')].find(a => a.textContent.includes(site)).textContent;
  check('cards say when the neighborhood is left to set', /Set on-site: neighborhood/.test(card('PadMapper')) && !/neighborhood/.test(card('StreetEasy')));
}

function testSavedListings(){
  console.log('\nSaved Listings: rent, beds and status');
  const save = (url, rent, beds) => {
    doc.getElementById('savedListingInput').value = url;
    doc.getElementById('savedListingRent').value = rent;
    doc.getElementById('savedListingBeds').value = beds;
    doc.getElementById('savedListingSaveBtn').click();
  };
  const stored = () => get('loadSavedListings')();
  const cards = () => [...doc.querySelectorAll('.saved-listing')];
  save('https://streeteasy.com/rental/111', '$3,200', '1');
  save('https://streeteasy.com/rental/222', '2,800', '0');
  save('https://streeteasy.com/rental/333', 'ask', '');
  check('rent is stored as a number, junk as blank', stored().map(x => x.rent).join() === ',2800,3200');
  setValue('#slSort', 'rent');
  check('sorting by rent puts the cheapest first and unknown last', cards().map(c => c.querySelector('[data-field=rent]').value).join('|') === '$2,800|$3,200|');
  setValue(cards()[1].querySelector('[data-field=status]'), 'toured');
  check('status is saved with the time it changed', stored().find(x => x.id.endsWith('111')).status === 'toured' && !!stored().find(x => x.id.endsWith('111')).updatedAt);
  setValue('#slFilter', 'toured');
  check('the list filters by status', cards().length === 1 && cards()[0].dataset.status === 'toured');
  setValue(cards()[0].querySelector('[data-field=status]'), 'applied');
  setValue('#slSort', 'status');
  check('a filter nothing matches any more shows everything', cards().length === 3 && cards()[0].dataset.status === 'applied');
  save('https://streeteasy.com/rental/111?utm=x', '', '');
  check('saving the same listing again keeps its rent, beds and status', (x => x.rent === 3200 && x.beds === '1' && x.status === 'applied')(stored().find(x => x.id.endsWith('111'))));
  const merged = get('mergeById')([{id:'a', status:'old', updatedAt:'2026-01-01'}], [{id:'a', status:'new', updatedAt:'2026-02-01'}], {});
  check('a later edit from another device wins the sync', merged.length === 1 && merged[0].status === 'new');
}

function testRentCheck(){
  console.log('\nRent increase checker');
  const c = get('checkRentIncrease');
  check('any increase breaks the 2026-27 freeze', (r => !r.stabilized.ok && r.goodCause.ok)(c(2800, 2900, '2027-01-01', 1)));
  check('the year before allowed 3% and 4.5%', c(2000, 2060, '2026-09-30', 1).stabilized.ok && !c(2000, 2061, '2026-09-30', 1).stabilized.ok && c(2000, 2090, '2026-09-30', 2).stabilized.ok);
  check('no limit is made up for a date without one', c(2000, 2000, '2027-10-01', 1).stabilized === null);
  check('an increase over the Good Cause standard is flagged', !c(3000, 3300, '2027-01-01', 1).goodCause.ok && c(3000, 3251, '2027-01-01', 1).goodCause.ok);
  doc.getElementById('rentCheckOld').value = '3000';
  doc.getElementById('rentCheckNew').value = '3300';
  doc.getElementById('rentCheckStart').value = '2027-01-01';
  doc.getElementById('rentCheckBtn').click();
  const text = doc.getElementById('rentCheckResult').textContent;
  check('the result shows the increase, both rules and the notice period', /\+10%/.test(text) && /\$300 more a month, \$3,600 a year/.test(text)
    && /\$300 a month over the limit/.test(text) && /\$48\.60 a month over the standard/.test(text) && /written notice/.test(text));
}

function testLeaseScanner(){
  console.log('\nLease scanner');
  const titles = t => get('scanLease')(t).map(f => f.title);
  const finds = (clause, title) => check(`finds: ${title}`, titles(clause).includes(title));
  finds('A late fee of $150 will be charged if rent is not paid by the 3rd.', 'Late fee above the legal cap');
  finds('Tenant shall deposit a security deposit equal to two months\' rent.', 'Deposit above one month of rent');
  finds('The deposit will be returned within sixty (60) days after the term ends.', 'Slow deposit return');
  finds('Tenant hereby waives trial by jury in any action.', 'Waives right to a jury trial');
  finds('Tenant waives all rights to a trial by jury and waives any claim for damages.', 'Tenant waives a right');
  finds('This lease is subject to automatic renewal unless Tenant gives notice.', 'Automatic lease renewal');
  finds('Owner may enter the apartment at any time without notice.', 'Entry without notice');
  finds('If Tenant leaves early, the balance of the rent for the term is due at once.', 'All remaining rent due if you leave early');
  finds('Tenant shall pay a broker fee of 15% of the annual rent.', 'Tenant pays a broker fee');
  finds('Pets are not permitted.', 'No-pets clause');
  finds('Tenant shall pay Owner\'s attorneys\' fees.', 'One-sided attorney fees clause');
  finds('Landlord may change the locks if rent is unpaid.', 'Landlord may change locks or remove belongings');
  finds('The move-in charge of $500 is non-refundable.', 'Non-refundable fee or deposit');
  const quiet = [
    'Tenant shall not change the locks without written consent.',
    'Tenant shall not, without Landlord\'s consent, change the locks.',
    'The security deposit is refundable, not non-refundable.',
    'A late fee of $50 or 5% of the monthly rent, whichever is less, applies after five days.',
    'The security deposit of one month\'s rent will be returned within 14 days.',
    'No failure to enforce a term shall be deemed a waiver of any right.',
    'Landlord may enter without notice in an emergency.',
    'Tenant shall not pay any broker fee.'
  ];
  quiet.forEach(c => check(`quiet on: ${c}`, titles(c).length === 0 || (console.error('    ' + titles(c)), false)));
  const lease = 'Tenant shall keep the apartment clean. '.repeat(150);
  check('a full lease with no Good Cause notice is pointed out', get('missingGoodCauseNotice')(lease) && !get('missingGoodCauseNotice')(lease + 'Good Cause Eviction Law notice.'));
}

async function testNearby(){
  console.log('\nWhat\'s Nearby: distances, rail and borough');
  const lat = 40.7549, lon = -73.984, mi = 1 / 69;
  elements = [
    {type:'node', lat:lat + 0.45 * mi, lon, tags:{amenity:'cafe', name:'Inside'}},
    {type:'node', lat:lat + 0.45 * mi, lon:lon + 0.45 * mi / Math.cos(lat * Math.PI / 180), tags:{amenity:'cafe', name:'Box corner'}},
    {type:'node', lat, lon, tags:{railway:'station', name:'Woodside', network:'Long Island Rail Road'}},
    {type:'node', lat, lon, tags:{amenity:'ferry_terminal', name:'Pier 11'}},
    {type:'way', center:{lat:lat + 0.0001, lon}, tags:{amenity:'ferry_terminal', name:'Pier 11'}},
    {type:'node', lat, lon, tags:{railway:'station', station:'subway', name:'Bryant Park'}},
    // A long park whose edge is 0.1 mi away and whose middle is over a mile away.
    {type:'way', tags:{leisure:'park', name:'Long Park'}, bounds:{minlat:lat + 0.1 * mi, maxlat:lat + 2.6 * mi, minlon:lon - 0.01, maxlon:lon + 0.01},
      geometry:[{lat:lat + 0.1 * mi, lon:lon - 0.01}, {lat:lat + 0.1 * mi, lon:lon + 0.01}, {lat:lat + 2.6 * mi, lon:lon + 0.01}, {lat:lat + 2.6 * mi, lon:lon - 0.01}]},
    {type:'relation', tags:{leisure:'park', name:'Two Piece Park'}, bounds:{minlat:lat, maxlat:lat + 0.4 * mi, minlon:lon, maxlon:lon},
      members:[{geometry:[{lat:lat + 0.4 * mi, lon}]}, {geometry:[{lat:lat + 0.2 * mi, lon}]}, {}]}
  ];
  queries.length = 0;
  const pois = await get('fetchNearbyPOIs')(lat, lon, 0.5, ['transit', 'coffee', 'parks']);
  const named = n => pois.find(p => p.name === n);
  check('a place past the radius at the corner of the box is dropped', !!named('Inside') && !named('Box corner'));
  check('a big park counts by its edge, not its middle', Math.abs(named('Long Park')?.miles - 0.1) < 0.005);
  check('a park in several pieces counts by the nearest one', Math.abs(named('Two Piece Park')?.miles - 0.2) < 0.005);
  check('trains and ferries are labeled, subway is not', named('Woodside')?.kind === 'LIRR' && named('Pier 11')?.kind === 'Ferry' && named('Bryant Park')?.kind === '');
  check('a landing mapped as a point and a building is listed once', pois.filter(p => p.name === 'Pier 11').length === 1);
  await get('fetchNearbyPOIs')(lat + 0.0001, lon + 0.0001, 0.5, ['transit', 'coffee', 'parks']);
  check('neighboring addresses send the same query, so they share a cached answer', queries.length === 2 && queries[0] === queries[1]);
  // Our server was refused by every mirror while the same mirrors answered a browser.
  proxyDown = true;
  const cafe = {type:'node', lat, lon, tags:{amenity:'cafe', name:'Direct'}};
  mirrors = {'overpass.private.coffee': {elements:[cafe]}, 'overpass.kumi.systems': {elements:[], remark:'runtime error'}};
  check('when the proxy fails, the browser asks a mirror itself', (await get('fetchNearbyPOIs')(lat, lon, 0.5, ['coffee']))[0]?.name === 'Direct');
  // Mirrors refused five tries out of six with a 504, then answered (Dec 30 2026).
  const realSetTimeout = window.setTimeout;
  window.setTimeout = (fn, ms, ...a) => realSetTimeout.call(window, fn, ms / 100, ...a);
  mirrors = {};
  realSetTimeout.call(window, () => { mirrors = {'overpass.kumi.systems': {elements:[cafe]}}; }, 50);
  check('a mirror that was busy is asked again', (await get('fetchNearbyPOIs')(lat, lon, 0.5, ['coffee']))[0]?.name === 'Direct');
  mirrors = {'overpass.kumi.systems': {elements:[]}};
  const failed = await get('fetchNearbyPOIs')(lat, lon, 0.5, ['coffee']).catch(e => e.message);
  check('an empty direct answer is not taken as nothing nearby', /busy right now/.test(failed));
  window.setTimeout = realSetTimeout;
  proxyDown = false;
  check('a picked suggestion keeps its borough', get('parseInput')('150 BROADWAY, Brooklyn, NY, USA').borough === 'BROOKLYN');
}

function testPlannerRooms(){
  console.log('\nLayout Planner: rooms');
  const state = () => JSON.parse(window.localStorage.getItem('aptPlannerState'));
  const spots = () => JSON.stringify(state().items.map(i => [i.type, i.x, i.y, i.rot]));
  const undo = () => doc.getElementById('plUndo').click();
  const add = type => doc.querySelector(`.pl-fi[data-type=${type}] .pl-m[data-d="1"]`).click();
  doc.getElementById('plAddRoom').click();
  doc.getElementById('plAddRoom').click();
  ['bedqueen', 'sofa3', 'desk'].forEach(add);
  const before = spots();
  check('furniture is placed', state().items.length === 3);
  setValue(doc.querySelector('.pl-rn'), 'Bedroom');
  check('renaming a room leaves the furniture alone', state().rooms[0].name === 'Bedroom' && spots() === before);
  undo();
  check('undo restores the name', state().rooms[0].name !== 'Bedroom' && spots() === before);
  doc.querySelector('.pl-x').click();
  check('removing a room keeps the furniture', state().rooms.length === 1 && state().items.length === 3);
  undo();
  check('undo brings the room and layout back', state().rooms.length === 2 && spots() === before);
  setValue(doc.querySelector('.pl-rw'), "14'");
  check('a resize applies and rooms do not overlap', state().rooms[0].w === 168 && state().rooms[1].x >= 168);
  undo();
  check('undo restores the size', state().rooms[0].w === 144);
  doc.querySelector('.pl-x').click(); doc.querySelector('.pl-x').click();
  check('removing every room clears the plan but remembers the pieces', state().items.length === 0 && state().counts.sofa3 === 1);
  doc.getElementById('plAddRoom').click();
  check('a new room gets the remembered pieces', state().items.length === 3);
}

(async () => {
  await new Promise(r => setTimeout(r, 100));
  testListingLinks();
  testSavedListings();
  testRentCheck();
  testLeaseScanner();
  await testNearby();
  testPlannerRooms();
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch(e => { console.error('Tools test crashed:', e); process.exit(1); });
