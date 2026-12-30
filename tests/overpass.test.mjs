// Run: node tests/overpass.test.mjs   (no dependencies; mocks fetch)
// Covers api/overpass.js: request validation, the mirror race (first non-empty
// answer wins, empty only when every mirror agrees), one retry round, the 502
// when every mirror fails twice, and the per-mirror timeout.
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const handler = require('../api/overpass.js');

const MIRRORS = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });

function fakeRes() {
  return {
    statusCode: null, headers: {}, body: undefined, ended: false,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; this.ended = true; return this; },
    end() { this.ended = true; return this; },
  };
}
async function call(req, fetchImpl) {
  const calls = [];
  globalThis.fetch = async (url, opts) => { calls.push({ url: String(url), opts }); return fetchImpl(String(url), opts, calls.length); };
  const res = fakeRes();
  await handler(req, res);
  return { res, calls };
}
const post = (body) => ({ method: 'POST', body });
const Q = '[out:json];node(1,2,3,4);out;';
const neverFetch = () => { throw new Error('should not fetch'); };

let n = 0;
async function test(name, fn) { await fn(); n++; console.log(`  ok - ${name}`); }

console.log('api/overpass.js');

await test('OPTIONS preflight gets 204 with CORS headers', async () => {
  const { res, calls } = await call({ method: 'OPTIONS' }, neverFetch);
  assert.equal(res.statusCode, 204);
  assert.equal(res.headers['access-control-allow-origin'], '*');
  assert.equal(calls.length, 0);
});

await test('GET works, so the edge can cache it, and other methods are a 405', async () => {
  const { res } = await call({ method: 'GET', query: { query: Q } }, () => json({ elements: [{ id: 1 }] }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { elements: [{ id: 1 }] });
  assert.equal((await call({ method: 'GET', query: {} }, neverFetch)).res.statusCode, 400);
  assert.equal((await call({ method: 'GET', query: { query: ['a', 'b'] } }, neverFetch)).res.statusCode, 400);
  assert.equal((await call({ method: 'DELETE' }, neverFetch)).res.statusCode, 405);
});

await test('missing or non-string query is a 400', async () => {
  for (const body of [undefined, {}, { query: '' }, { query: 42 }, 'not json']) {
    const { res, calls } = await call(post(body), neverFetch);
    assert.equal(res.statusCode, 400, JSON.stringify(body));
    assert.equal(calls.length, 0);
  }
});

await test('query over 8000 chars is a 413', async () => {
  const { res, calls } = await call(post({ query: 'x'.repeat(8001) }), neverFetch);
  assert.equal(res.statusCode, 413);
  assert.equal(calls.length, 0);
});

await test('a JSON string body is parsed, and every mirror gets a form-encoded POST', async () => {
  const { res, calls } = await call(post(JSON.stringify({ query: Q })), () => json({ elements: [{ id: 1 }] }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { elements: [{ id: 1 }] });
  assert.match(res.headers['cache-control'], /s-maxage=86400/);
  assert.equal(calls.length, MIRRORS);
  assert.equal(new Set(calls.map((c) => c.url)).size, MIRRORS);
  for (const c of calls) {
    assert.equal(c.opts.method, 'POST');
    assert.equal(c.opts.body, 'data=' + encodeURIComponent(Q));
    assert.equal(c.opts.headers['Content-Type'], 'application/x-www-form-urlencoded');
    assert.ok(c.opts.headers['User-Agent'], 'some mirrors 406 without a User-Agent');
  }
});

await test('a fast empty mirror does not beat a slower mirror with real data', async () => {
  // Real regression: a mirror answered 200 with zero elements for a Midtown
  // bbox that had 164 matches elsewhere, and the user saw "Nothing found".
  const signals = [];
  const { res } = await call(post({ query: Q }), async (url, opts) => {
    signals.push(opts.signal);
    if (url.includes('kumi')) return json({ elements: [] });
    if (url.includes('//overpass-api.de')) { await sleep(50); return json({ elements: [{ id: 'cafe' }] }); }
    return new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new Error('aborted'))));
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.elements, [{ id: 'cafe' }]);
  assert.ok(signals.every((s) => s.aborted), 'the winning answer aborts the other mirrors');
});

await test('empty is returned only when every mirror answers empty', async () => {
  const { res, calls } = await call(post({ query: Q }), () => json({ elements: [] }));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { elements: [] });
  assert.equal(calls.length, MIRRORS, 'no retry for a genuine empty answer');
});

await test('empty beats errors when some mirrors fail and the rest are empty', async () => {
  const { res } = await call(post({ query: Q }), (url) => (url.includes('kumi') ? json({ elements: [] }) : json({}, 503)));
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { elements: [] });
});

const broken = () => json({ elements: [], remark: 'runtime error: open64: 2 No such file or directory /opt/osm/db//osm3s_osm_base Unix_Socket::7' });

await test('a mirror answering empty with a runtime-error remark counts as failed, not empty', async () => {
  const { res } = await call(post({ query: Q }), (url) => (/kumi|coffee/.test(url) ? broken() : json({}, 429)));
  assert.equal(res.statusCode, 502);
  assert.match(res.body.detail, /error|429/);
});

await test('broken mirrors do not hide a healthy one with data', async () => {
  const { res } = await call(post({ query: Q }), async (url) => {
    if (/kumi|coffee/.test(url)) return broken();
    if (url.includes('lz4')) return json({}, 503);
    await sleep(20);
    return json({ elements: [{ id: 1 }] });
  });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body, { elements: [{ id: 1 }] });
  assert.match(res.headers['cache-control'], /s-maxage/);
});

await test('an empty answer is not cached at the edge', async () => {
  const { res } = await call(post({ query: Q }), () => json({ elements: [] }));
  assert.equal(res.headers['cache-control'], 'no-store');
});

await test('a fully failed first round is retried once and can succeed', async () => {
  const { res, calls } = await call(post({ query: Q }), (url, opts, i) => {
    if (i <= MIRRORS) return Promise.reject(new TypeError('fetch failed'));
    return json({ elements: [{ id: 2 }] });
  });
  assert.equal(calls.length, MIRRORS * 2);
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.body.elements, [{ id: 2 }]);
});

await test('two fully failed rounds give a 502 with the last error as detail', async () => {
  const { res, calls } = await call(post({ query: Q }), () => json({}, 429));
  assert.equal(calls.length, MIRRORS * 2, 'exactly one retry round, no more');
  assert.equal(res.statusCode, 502);
  assert.equal(res.body.error, 'All Overpass mirrors failed');
  assert.match(res.body.detail, /returned 429/);
});

await test('a hung mirror times out with a readable message', async () => {
  // Shrink the 20s per-mirror timer so this runs in milliseconds.
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 20000 ? 5 : ms, ...a);
  try {
    const { res, calls } = await call(post({ query: Q }), (url, opts) =>
      new Promise((_, reject) => opts.signal.addEventListener('abort', () => reject(new Error('This operation was aborted')))));
    assert.equal(calls.length, MIRRORS * 2);
    assert.equal(res.statusCode, 502);
    assert.match(res.body.detail, /timed out/);
    assert.doesNotMatch(res.body.detail, /aborted/);
  } finally {
    globalThis.setTimeout = realSetTimeout;
  }
});

console.log(`${n} passed`);
