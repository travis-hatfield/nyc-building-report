// Run: node tests/scout.test.mjs
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const handler = createRequire(import.meta.url)('../api/scout.js');

const today = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' }).format(new Date());
const csv = (rows) => rows.map((r) => r.map((c) => `"${c}"`).join(',')).join('\n');
const header = ['Score', 'Neighborhood', '', '🏠 Address', 'Unit', 'Beds', '', 'Basis', '', '', 'Concession', '', 'Elevator', 'Cats', 'DW', 'W/D', '', 'URL', 'Price change', 'Flag'];
const row = ['██', 'Upper West Side', '0.626', '2645 Broadway', '3SW', '1BR', '3095', '1BR', '2997', '5', '1 month free', '', 'Yes', '', 'Yes', '', 'FALSE', 'https://streeteasy.com/building/x/3sw', '', ''];
const bad = [...row]; bad[17] = 'https://example.com/';

global.fetch = async () => ({ ok: true, text: async () => csv([[today], ['key'], header, row, bad]) });
let body;
const res = { setHeader() {}, status() { return this; }, json(v) { body = v; } };
await handler({ query: { tab: 'latest' } }, res);

assert.equal(body.length, 2);
assert.equal(body[0].address, '2645 Broadway');
assert.equal(body[0].netEffective, 2997);
assert.equal(body[0].link, 'https://streeteasy.com/building/x/3sw');
assert.equal(body[1].link, null);
console.log('scout tests passed');
