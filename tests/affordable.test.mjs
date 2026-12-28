// Run: node tests/affordable.test.mjs   (needs jsdom)
// The agent-listings section must explain WHY it is empty (feed not set up, watcher never ran,
// a source failed, request failed) instead of looking like there are simply no listings.
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const js = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'js', 'affordable-live.js'), 'utf8');

async function agentsHtml(feed){
  const dom = new JSDOM('<div id="tab-affordable" class="active"></div>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window;
  w.AbortSignal.timeout = () => undefined;
  w.fetch = async (u) => {
    u = String(u);
    if (u.includes('/api/affordable-feed')) return typeof feed === 'function' ? feed() : { ok: feed.status ? feed.status < 400 : true, status: feed.status || 200, json: async () => feed.body };
    if (u.includes('/api/hdc')) return { ok: true, status: 200, json: async () => [] };
    return { ok: true, status: 200, json: async () => ({ lotteries: [], partial: false }) };
  };
  w.eval(js);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  return w.document.getElementById('liveAgents').innerHTML;
}

const listing = { building: 'The Grand', address: '1 Main St', unitSize: 'Studio', borough: 'Brooklyn', incomeLimits: [], source: 'Agent A', sourceUrl: 'https://a.example' };

let h = await agentsHtml({ body: { configured: false, listings: [], sources: [] } });
assert.match(h, /not connected/); assert.match(h, /Upstash Redis/);

h = await agentsHtml({ body: { configured: true, listings: [], sources: [{ name: 'A', checked: null }, { name: 'B', checked: null }] } });
assert.match(h, /has not checked any pages yet/);

h = await agentsHtml({ body: { configured: true, listings: [listing], sources: [{ name: 'Agent A', checked: 1, ok: true }, { name: 'Agent B', checked: 1, ok: false, error: 'HTTP 403' }] } });
assert.match(h, /1 of 2 watched pages failed/); assert.match(h, /Agent B/); assert.match(h, /HTTP 403/);
assert.match(h, /The Grand/);

h = await agentsHtml({ body: { configured: true, listings: [], sources: [{ name: 'Agent A', checked: 1, ok: true }] } });
assert.match(h, /No open listings on the 1 page checked successfully/);
assert.doesNotMatch(h, /class="err"/);

h = await agentsHtml({ status: 502, body: { error: 'Redis answered 401' } });
assert.match(h, /could not load \(Redis answered 401\)/);

h = await agentsHtml(() => { throw new TypeError('Failed to fetch'); });
assert.match(h, /could not load \(Failed to fetch\)/);

// /api/lotteries: parses the city's HTML tables, survives one failing list, reports both failing.
const { createRequire } = await import('node:module');
const lotteries = createRequire(import.meta.url)('../api/lotteries.js');
async function callLotteries(answer){
  global.fetch = async (u) => { const body = answer(String(u)); return { ok: body !== null, status: body === null ? 500 : 200, json: async () => body }; };
  const out = { headers: {} };
  const res = { setHeader(k, v) { out.headers[k] = v; }, status(c) { out.status = c; return this; }, json(v) { out.body = v; } };
  await lotteries({}, res);
  return out;
}
const tier = { ami: '80% AMI', unitTypes: [{ unitSize: '1 Bedroom', monthlyRent: '$2,283.00', householdSize: '<tr><td>1 person</td><td>2 people</td>', annualHouseholdIncome: '<td>$84,858.00 - $95,040.00</td><td>$84,858.00 - $108,560.00</td>' }] };
const city = (searchOk) => (u) => u.includes('SearchLotteries') ? (searchOk ? { rentals: [{ lotteryId: 1, borough: 'Brooklyn\r\n', endIn: 3 }] } : null)
  : u.includes('GetLatestLotteries') ? [{ lotteryId: 1, borough: 'Brooklyn\r\n', endIn: 3 }]
  : u.includes('GetLotteryAdvertisement') ? { lotteryName: 'A ', endDate: null, lotteryBuildings: [{ address: '1 Main St', city: 'Brooklyn' }] } : [tier];
let out = await callLotteries(city(true));
assert.equal(out.status, 200); assert.equal(out.body.partial, false); assert.equal(out.body.lotteries.length, 1);
assert.deepEqual(out.body.lotteries[0].units, [{ unitSize: '1 BR', rent: 2283, ami: 80, limits: [{ hh: 1, min: 84858, max: 95040 }, { hh: 2, min: 84858, max: 108560 }] }]);
assert.equal(out.body.lotteries[0].endsInDays, 3); assert.equal(out.body.lotteries[0].borough, 'Brooklyn');
out = await callLotteries(city(false));
assert.equal(out.body.lotteries.length, 1); assert.equal(out.body.partial, true); assert.match(out.headers['Cache-Control'], /s-maxage=120/);
out = await callLotteries(() => null);
assert.equal(out.status, 502); assert.equal(out.headers['Cache-Control'], 'no-store');

// Borough and bedroom filters cover all three lists; unknown sizes and boroughs stay visible.
{
  const dom = new JSDOM('<div id="tab-affordable" class="active"></div>', { runScripts: 'outside-only', url: 'http://localhost/' });
  const w = dom.window, $ = (id) => w.document.getElementById(id);
  w.AbortSignal.timeout = () => undefined;
  const lot = (name, borough, sizes) => ({ id: name, name, address: '', borough, units: sizes.map((unitSize) => ({ unitSize, rent: 1000, limits: [] })) });
  w.fetch = async (u) => ({ ok: true, status: 200, json: async () => /hdc/.test(u)
    ? [{ building: 'H1', borough: 'queens', bedrooms: '1-Bedroom, 3-Bedroom' }, { building: 'H2', borough: 'bronx', bedrooms: 'Studio' }]
    : /feed/.test(u) ? { configured: true, sources: [], listings: [{ ...listing, building: 'A1', borough: 'queens', unitSize: '2br' }, { ...listing, building: 'A2', borough: 'unknown', unitSize: 'unknown' }] }
    : { lotteries: [lot('L1', 'Queens', ['Studio', '1 BR']), lot('L2', 'Bronx', ['1 BR'])], partial: false } });
  w.eval(js);
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 5));
  const names = () => [...w.document.querySelectorAll('.ap-name')].map((n) => n.textContent).join();
  const pick = (id, v) => { $(id).value = v; $(id).dispatchEvent(new w.Event('change')); };
  assert.equal(names(), 'L1,L2,H1,H2,A1,A2');
  pick('liveBorough', 'queens');
  assert.equal(names(), 'L1,H1,A1,A2');
  assert.match($('liveStatus').textContent, /1 of 2 open/);
  pick('liveBeds', '1');
  assert.equal(names(), 'L1,H1,A2');
  assert.ok(!$('liveLotteries').textContent.includes('Studio'));
  pick('liveBeds', '3');
  assert.equal(names(), 'H1,A2');
  assert.deepEqual([...w.__affLive.bedCounts('1-Bedroom, Studio')], [1, 0]);
  assert.deepEqual([...w.__affLive.bedCounts('unknown')], []);
}

console.log('affordable tests passed');
