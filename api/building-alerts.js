// Vercel serverless function: /api/building-alerts
// Alerts when a watched building gets new HPD violations or complaints.
//   POST {token?, email?, buildings:[{house, forms, boro, label}]}  save this device's watched buildings
//   GET  ?token=T                  this device's alerts and email status
//   GET  ?confirm=T.CODE           confirm an email address (link sent by email)
//   GET  ?unsub=T                  stop emails (in-app alerts keep working)
//   GET  ?run=1 + x-watch-secret   check due buildings (called by .github/workflows/watch.yml)
// Needs Upstash Redis. Email is optional: with RESEND_API_KEY and ALERT_FROM_EMAIL set,
// confirmed addresses get one email per run; without them alerts show in the Watchlist tab only.
const crypto = require('crypto');
const store = require('./_lib/store');
const A = require('./_lib/building-alerts');

const CHECK_EVERY_MS = 6 * 3600000; // HPD data updates daily
const MAX_PER_RUN = 12;
const MAX_TRACKED = 500;
const ALERTS_KEPT = 50;
const subKey = (t) => `ba:sub:${t}`;
const bldKey = (id) => `ba:bld:${id}`;
const SET = 'ba:blds';
const validToken = (t) => typeof t === 'string' && /^[a-f0-9]{32}$/.test(t);
const newToken = () => crypto.randomBytes(16).toString('hex');

function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'nyc-building-report.vercel.app';
  return `https://${host}`;
}

function page(res, status, msg) {
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.status(status).send(`<!doctype html><meta name="viewport" content="width=device-width"><title>Building alerts</title>
<body style="font:16px/1.5 Arial,sans-serif;max-width:520px;margin:60px auto;padding:0 20px"><div style="border-top:6px solid #111;padding-top:12px">${msg}</div>
<p><a href="/">Back to NYC Apartment Search</a></p></body>`);
}

function publicSub(sub) {
  return {
    email: sub.email || null, emailConfirmed: Boolean(sub.email && sub.confirmed),
    emailAvailable: A.emailConfigured(), buildings: sub.buildings.length, alerts: sub.alerts || [],
  };
}

async function subscribe(req, res) {
  let body = req.body;
  if (typeof body === 'string') { try { body = JSON.parse(body); } catch (e) { body = null; } }
  if (!body || !Array.isArray(body.buildings)) return res.status(400).json({ error: 'buildings list required' });
  const buildings = body.buildings.map(A.cleanBuilding).filter(Boolean).slice(0, A.MAX_BUILDINGS);

  const token = validToken(body.token) ? body.token : newToken();
  const sub = (await store.getJson(subKey(token))) || { buildings: [], alerts: [], createdAt: Date.now() };
  const before = new Set(sub.buildings);
  const after = new Set(buildings.map((b) => b.id));

  // Email: a new address must be confirmed from a link sent to it before any alert goes there.
  let confirmSent = false, confirmError = null;
  if ('email' in body) {
    const email = body.email ? A.cleanEmail(body.email) : null;
    if (body.email && !email) return res.status(400).json({ error: 'That email address does not look right.' });
    if (email !== (sub.email || null)) {
      sub.email = email; sub.confirmed = false; sub.code = email ? newToken() : null;
      if (email && A.emailConfigured()) {
        const link = `${siteUrl(req)}/api/building-alerts?confirm=${token}.${sub.code}`;
        try {
          await A.sendEmail(email, 'Confirm building alerts',
          `<p style="font:15px Arial,sans-serif">Someone asked to email this address when buildings on their NYC Apartment Search Watchlist get new HPD violations or complaints.</p>
           <p style="font:15px Arial,sans-serif"><a href="${link}">Yes, send me alerts</a></p>
           <p style="font:12px Arial,sans-serif;color:#777">If it wasn't you, ignore this email and nothing will be sent.</p>`);
          confirmSent = true;
        } catch (e) { confirmError = 'Could not send the confirmation email. Try again later.'; }
      }
    }
  }

  const tracked = Number(await store.cmd(['SCARD', SET])) || 0;
  let added = 0;
  for (const b of buildings) {
    const st = (await store.getJson(bldKey(b.id))) || null;
    if (!st && tracked + added >= MAX_TRACKED) continue;
    const next = { ...(st || {}), ...b, subs: [...new Set([...((st && st.subs) || []), token])] };
    await store.setJson(bldKey(b.id), next);
    if (!st) { await store.cmd(['SADD', SET, b.id]); added++; }
  }
  for (const id of before) {
    if (after.has(id)) continue;
    const st = await store.getJson(bldKey(id));
    if (!st) continue;
    st.subs = (st.subs || []).filter((t) => t !== token);
    if (st.subs.length) await store.setJson(bldKey(id), st);
    else { await store.del(bldKey(id)); await store.cmd(['SREM', SET, id]); }
  }
  sub.buildings = [...after];
  await store.setJson(subKey(token), sub);
  res.status(200).json({ token, confirmSent, confirmError, ...publicSub(sub) });
}

async function run(req, res) {
  const secret = process.env.WATCH_SECRET;
  const given = req.headers['x-watch-secret'] || req.query.key;
  if (!secret || given !== secret) return res.status(401).json({ error: 'unauthorized' });

  const ids = (await store.cmd(['SMEMBERS', SET])) || [];
  const states = await store.mgetJson(ids.map(bldKey));
  const now = Date.now();
  const due = ids.map((id, i) => states[i]).filter((s) => s && (!s.checkedAt || now - s.checkedAt >= CHECK_EVERY_MS))
    .sort((a, b) => (a.checkedAt || 0) - (b.checkedAt || 0)).slice(0, MAX_PER_RUN);

  const bySub = new Map(); // token -> alerts found this run
  const results = [];
  for (let i = 0; i < due.length; i += 3) {
    await Promise.all(due.slice(i, i + 3).map(async (st) => {
      try {
        const d = A.diff(st, await A.fetchRecent(st, now));
        Object.assign(st, { seenV: d.seenV, seenC: d.seenC, checkedAt: now, fails: 0, error: null });
        if (d.newViolations.length || d.newComplaints.length) {
          const alert = { at: new Date(now).toISOString(), building: st.id, label: st.label, violations: d.newViolations, complaints: d.newComplaints };
          for (const t of st.subs || []) { if (!bySub.has(t)) bySub.set(t, []); bySub.get(t).push(alert); }
        }
        results.push({ id: st.id, violations: d.newViolations.length, complaints: d.newComplaints.length });
      } catch (e) {
        Object.assign(st, { checkedAt: now, fails: (st.fails || 0) + 1, error: e.message });
        results.push({ id: st.id, error: e.message });
      }
      await store.setJson(bldKey(st.id), st);
    }));
  }

  let emailed = 0;
  for (const [token, alerts] of bySub) {
    const sub = await store.getJson(subKey(token));
    if (!sub) continue;
    sub.alerts = [...alerts, ...(sub.alerts || [])].slice(0, ALERTS_KEPT);
    await store.setJson(subKey(token), sub);
    if (sub.email && sub.confirmed) {
      const subject = alerts.length === 1 ? `${alerts[0].label}: ${A.summary(alerts[0])}` : `${alerts.length} watched buildings have new HPD records`;
      try {
        if (await A.sendEmail(sub.email, subject, A.emailHtml(alerts, { site: `${siteUrl(req)}/?tab=watchlist`, unsub: `${siteUrl(req)}/api/building-alerts?unsub=${token}` }))) emailed++;
      } catch (e) { results.push({ email: 'failed', error: e.message }); }
    }
  }
  res.status(200).json({ tracked: ids.length, checked: due.length, alerted: bySub.size, emailed, results });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  req.query = req.query || {};
  if (!store.configured()) return res.status(200).json({ configured: false });
  try {
    if (req.method === 'POST') return await subscribe(req, res);
    if (req.query.run) return await run(req, res);
    if (req.query.confirm) {
      const [token, code] = String(req.query.confirm).split('.');
      const sub = validToken(token) && (await store.getJson(subKey(token)));
      if (!sub || !sub.email || !code || sub.code !== code) return page(res, 400, '<p>This confirmation link is not valid any more.</p>');
      sub.confirmed = true; await store.setJson(subKey(token), sub);
      return page(res, 200, `<h2 style="margin:0">Alerts are on</h2><p>We'll email ${sub.email.replace(/[<>&]/g, '')} when a building on your Watchlist gets new HPD violations or complaints.</p>`);
    }
    if (req.query.unsub) {
      const token = String(req.query.unsub);
      const sub = validToken(token) && (await store.getJson(subKey(token)));
      if (sub) { sub.email = null; sub.confirmed = false; sub.code = null; await store.setJson(subKey(token), sub); }
      return page(res, 200, '<h2 style="margin:0">Emails stopped</h2><p>You will not get more alert emails. New records still show in your Watchlist.</p>');
    }
    if (validToken(req.query.token)) {
      const sub = await store.getJson(subKey(req.query.token));
      return res.status(200).json({ configured: true, ...(sub ? publicSub(sub) : { missing: true }) });
    }
    return res.status(200).json({ configured: true, emailAvailable: A.emailConfigured() });
  } catch (e) {
    return res.status(502).json({ error: e.message });
  }
};
