// Run: node tests/building-alerts.test.mjs   (no dependencies; mocks fetch, Redis, Open Data and email)
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const A = require('../api/_lib/building-alerts.js');

// Input checks
assert.equal(A.cleanBuilding({ house: '350', boro: 'manhattan', forms: ['5 AVENUE', '5TH AVENUE'] }).id, 'MANHATTAN|350|5 AVENUE');
assert.equal(A.cleanBuilding({ house: "1' OR 1=1", boro: 'MANHATTAN', forms: ['X'] }), null);
assert.equal(A.cleanBuilding({ house: '1', boro: 'NEWARK', forms: ['X'] }), null);
assert.deepEqual(A.cleanBuilding({ house: '1', boro: 'BRONX', forms: ['OK STREET', 'BAD;STREET'] }).forms, ['OK STREET']);
assert.equal(A.cleanEmail('Me@Example.com'), 'me@example.com');
assert.equal(A.cleanEmail('nope'), null);

// diff: first check is a baseline, later checks report only new ids
const rows1 = { violations: [{ violationid: '1', class: 'B' }], complaints: [{ complaint_id: '10', major_category: 'HEAT' }] };
const d1 = A.diff({}, rows1);
assert.equal(d1.newViolations.length + d1.newComplaints.length, 0);
const rows2 = { violations: [{ violationid: '2', class: 'C', novdescription: 'mice' }, { violationid: '1' }],
  complaints: [{ complaint_id: '11', major_category: 'PLUMBING', minor_category: 'LEAK' }, { complaint_id: '11', major_category: 'PAINT' }, { complaint_id: '10' }] };
const d2 = A.diff(d1, rows2);
assert.deepEqual(d2.newViolations.map((v) => v.id), ['2']);
assert.equal(d2.newComplaints.length, 1, 'problems of one complaint group together');
assert.deepEqual(d2.newComplaints[0].problems, ['PLUMBING: LEAK', 'PAINT']);
assert.equal(A.summary({ violations: d2.newViolations, complaints: d2.newComplaints }), '1 new violation (1 class C) and 1 new complaint');
assert.ok(!A.emailHtml([{ label: '<x>', violations: [], complaints: [] }], { site: 's', unsub: 'u' }).includes('<x>'));

// End to end through the endpoint
const mem = new Map(); const sets = new Map(); const emails = []; let socrataWhere = [];
let violations = [{ violationid: '1', class: 'B', inspectiondate: '2026-12-01T00:00:00' }];
process.env.WATCH_SECRET = 's'; process.env.UPSTASH_REDIS_REST_URL = 'http://r'; process.env.UPSTASH_REDIS_REST_TOKEN = 't';
const json = (body) => ({ ok: true, status: 200, json: async () => body });
const redis = (result) => json({ result });
globalThis.fetch = async (u, o) => {
  u = String(u);
  if (u === 'http://r') {
    const [c, k, ...rest] = JSON.parse(o.body);
    if (c === 'GET') return redis(mem.get(k) ?? null);
    if (c === 'SET') { mem.set(k, rest[0]); return redis('OK'); }
    if (c === 'DEL') { mem.delete(k); return redis(1); }
    if (c === 'MGET') return redis([k, ...rest].map((x) => mem.get(x) ?? null));
    const s = sets.get(k) || new Set(); sets.set(k, s);
    if (c === 'SADD') { rest.forEach((x) => s.add(x)); return redis(1); }
    if (c === 'SREM') { rest.forEach((x) => s.delete(x)); return redis(1); }
    if (c === 'SCARD') return redis(s.size);
    if (c === 'SMEMBERS') return redis([...s]);
  }
  if (u.includes('wvxf-dwi5')) { socrataWhere.push(new URL(u).searchParams.get('$where')); return json(violations); }
  if (u.includes('ygpa-z7cr')) return json([]);
  if (u.includes('resend')) { emails.push(JSON.parse(o.body)); return json({ id: 'e' }); }
  throw new Error('unexpected fetch ' + u);
};
const handler = require('../api/building-alerts.js');
async function call(req) {
  let out = { status: 0, body: null };
  const res = { setHeader() {}, status(s) { out.status = s; return res; }, json(b) { out.body = b; return res; }, send(b) { out.body = b; return res; } };
  await handler({ headers: {}, query: {}, ...req }, res);
  return out;
}

// No email provider: subscribing works, nothing is emailed.
let r = await call({ method: 'POST', body: { email: 'a@b.co', buildings: [{ house: '350', boro: 'MANHATTAN', forms: ['5 AVENUE', '5TH AVENUE', 'FIFTH AVENUE'], label: '350 5th Ave' }] } });
assert.equal(r.status, 200); assert.equal(r.body.emailAvailable, false); assert.equal(r.body.confirmSent, false);
const token = r.body.token; assert.match(token, /^[a-f0-9]{32}$/);
assert.equal((await call({ query: { run: '1' } })).status, 401, 'run needs the secret');
r = await call({ headers: { 'x-watch-secret': 's' }, query: { run: '1' } });
assert.equal(r.body.checked, 1); assert.equal(r.body.alerted, 0, 'first check is a baseline');
assert.ok(socrataWhere[0].includes("'FIFTH AVENUE'") && socrataWhere[0].includes("boro='MANHATTAN'"));
r = await call({ headers: { 'x-watch-secret': 's' }, query: { run: '1' } });
assert.equal(r.body.checked, 0, 'not due again for 6 hours');

// Next day: a new violation shows up in the device's alerts.
const bk = 'ba:bld:MANHATTAN|350|5 AVENUE';
mem.set(bk, JSON.stringify({ ...JSON.parse(mem.get(bk)), checkedAt: 0 }));
violations = [{ violationid: '2', class: 'C', novdescription: 'mice', inspectiondate: '2026-12-13T00:00:00' }, ...violations];
r = await call({ headers: { 'x-watch-secret': 's' }, query: { run: '1' } });
assert.equal(r.body.alerted, 1); assert.equal(r.body.emailed, 0);
r = await call({ query: { token } });
assert.equal(r.body.alerts.length, 1); assert.equal(r.body.alerts[0].violations[0].text, 'mice');
assert.equal(r.body.email, 'a@b.co'); assert.equal(r.body.emailConfirmed, false);

// With an email provider: confirmation first, then alert emails.
process.env.RESEND_API_KEY = 'k'; process.env.ALERT_FROM_EMAIL = 'alerts@x.co';
r = await call({ method: 'POST', headers: { host: 'site.test' }, body: { token, email: 'c@d.co', buildings: [{ house: '350', boro: 'MANHATTAN', forms: ['5 AVENUE'] }] } });
assert.equal(r.body.confirmSent, true); assert.equal(emails.length, 1);
const link = /href="([^"]+confirm=[^"]+)"/.exec(emails[0].html)[1];
assert.ok(link.startsWith('https://site.test/api/building-alerts?confirm='));
assert.equal((await call({ query: { confirm: `${token}.wrong` } })).status, 400);
assert.equal((await call({ query: { confirm: new URL(link).searchParams.get('confirm') } })).status, 200);
mem.set(bk, JSON.stringify({ ...JSON.parse(mem.get(bk)), checkedAt: 0 }));
violations = [{ violationid: '3', class: 'A', novdescription: 'paint' }, ...violations];
r = await call({ headers: { 'x-watch-secret': 's', host: 'site.test' }, query: { run: '1' } });
assert.equal(r.body.emailed, 1); assert.equal(emails[1].to[0], 'c@d.co'); assert.match(emails[1].subject, /1 new violation/);
assert.ok(emails[1].html.includes(`unsub=${token}`));

// Unsubscribe keeps in-app alerts; removing every building stops tracking it.
await call({ query: { unsub: token } });
assert.equal((await call({ query: { token } })).body.email, null);
await call({ method: 'POST', body: { token, buildings: [], email: null } });
assert.equal(mem.has(bk), false); assert.equal(sets.get('ba:blds').size, 0);

// Without Redis the endpoint says so instead of failing.
delete process.env.UPSTASH_REDIS_REST_URL;
assert.equal((await call({ query: {} })).body.configured, false);
console.log('building-alerts tests passed');
