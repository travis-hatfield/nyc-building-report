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
    return { ok: true, status: 200, json: async () => ({ rentals: [] }) };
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

console.log('affordable tests passed');
