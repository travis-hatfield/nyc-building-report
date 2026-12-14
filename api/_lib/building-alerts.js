// Watched-building alerts: find new HPD violations and complaints for saved buildings.
// Pure helpers plus the Socrata queries; api/building-alerts.js wires them to Redis and email.
const BOROS = ['MANHATTAN', 'BROOKLYN', 'QUEENS', 'BRONX', 'STATEN ISLAND'];
const MAX_BUILDINGS = 25;
const WINDOW_DAYS = 120; // only look at recent rows; older ones are never "new"
const SEEN_CAP = 400;

const soql = (s) => String(s).replace(/'/g, "''");

// The browser sends the street spellings it already matches with (5, 5TH and FIFTH),
// so the server never re-implements address matching. Validate, don't trust.
function cleanBuilding(b) {
  if (!b || typeof b !== 'object') return null;
  const house = String(b.house || '').toUpperCase().trim();
  const boro = String(b.boro || '').toUpperCase().trim();
  const forms = (Array.isArray(b.forms) ? b.forms : [])
    .map((f) => String(f).toUpperCase().replace(/\s+/g, ' ').trim())
    .filter((f) => /^[A-Z0-9 '&.\-]{1,60}$/.test(f)).slice(0, 16);
  if (!/^[0-9A-Z][0-9A-Z \-\/]{0,11}$/.test(house) || !BOROS.includes(boro) || !forms.length) return null;
  const label = String(b.label || `${house} ${forms[0]}`).replace(/[<>]/g, '').slice(0, 80);
  return { id: `${boro}|${house}|${forms[0]}`, house, boro, forms: [...new Set(forms)], label };
}

function cleanEmail(e) {
  const s = String(e || '').trim().toLowerCase();
  return /^[^\s@<>"',;]{1,64}@[a-z0-9.-]{1,190}\.[a-z]{2,}$/.test(s) ? s : null;
}

async function socrata(dataset, params) {
  const url = `https://data.cityofnewyork.us/resource/${dataset}.json?${new URLSearchParams(params)}`;
  const headers = process.env.SOCRATA_APP_TOKEN ? { 'X-App-Token': process.env.SOCRATA_APP_TOKEN } : {};
  const r = await fetch(url, { headers, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`Open Data answered ${r.status}`);
  return r.json();
}

async function fetchRecent(b, now = Date.now()) {
  const since = new Date(now - WINDOW_DAYS * 86400000).toISOString().slice(0, 10) + 'T00:00:00';
  const forms = b.forms.map((f) => `'${soql(f)}'`).join(',');
  const h = soql(b.house);
  const [violations, complaints] = await Promise.all([
    socrata('wvxf-dwi5', {
      $select: 'violationid,class,inspectiondate,novdescription,apartment',
      $where: `housenumber='${h}' AND streetname in(${forms}) AND boro='${soql(b.boro)}' AND inspectiondate>'${since}'`,
      $order: 'inspectiondate DESC', $limit: '200',
    }),
    socrata('ygpa-z7cr', {
      $select: 'complaint_id,received_date,major_category,minor_category,apartment',
      $where: `house_number='${h}' AND street_name in(${forms}) AND borough='${soql(b.boro)}' AND received_date>'${since}'`,
      $order: 'received_date DESC', $limit: '300',
    }),
  ]);
  return { violations, complaints };
}

// Compare fresh rows with the ids seen before. The first check only records a baseline:
// a building's whole history is not "new" just because it was added today.
function diff(state, rows) {
  const firstRun = !state.seenV;
  const seenV = new Set(state.seenV || []), seenC = new Set(state.seenC || []);
  const newV = [], newC = new Map();
  for (const r of rows.violations) {
    const id = String(r.violationid || ''); if (!id || seenV.has(id)) continue;
    seenV.add(id);
    if (!firstRun) newV.push({ id, cls: r.class || '?', date: (r.inspectiondate || '').slice(0, 10), text: String(r.novdescription || '').slice(0, 160), apt: r.apartment || '' });
  }
  for (const r of rows.complaints) { // one row per problem: group by complaint
    const id = String(r.complaint_id || ''); if (!id || seenC.has(id)) continue;
    if (!newC.has(id)) newC.set(id, { id, date: (r.received_date || '').slice(0, 10), apt: r.apartment || '', problems: [] });
    const p = [r.major_category, r.minor_category].filter(Boolean).join(': ');
    if (p && newC.get(id).problems.length < 3) newC.get(id).problems.push(p);
  }
  for (const id of newC.keys()) seenC.add(id);
  return {
    seenV: [...seenV].slice(-SEEN_CAP), seenC: [...seenC].slice(-SEEN_CAP),
    newViolations: newV, newComplaints: firstRun ? [] : [...newC.values()],
  };
}

function summary(a) {
  const parts = [];
  if (a.violations.length) {
    const c = a.violations.filter((v) => v.cls === 'C').length;
    parts.push(`${a.violations.length} new violation${a.violations.length > 1 ? 's' : ''}${c ? ` (${c} class C)` : ''}`);
  }
  if (a.complaints.length) parts.push(`${a.complaints.length} new complaint${a.complaints.length > 1 ? 's' : ''}`);
  return parts.join(' and ');
}

const escHtml = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function emailHtml(alerts, links) {
  const blocks = alerts.map((a) => `
    <h3 style="margin:18px 0 4px;font:800 17px Arial,sans-serif">${escHtml(a.label)}</h3>
    <p style="margin:0 0 6px;color:#555">${escHtml(summary(a))}</p>
    <ul style="margin:0;padding-left:18px">
      ${a.violations.slice(0, 8).map((v) => `<li>Class ${escHtml(v.cls)} violation, ${escHtml(v.date)}${v.apt ? `, apt ${escHtml(v.apt)}` : ''}: ${escHtml(v.text)}</li>`).join('')}
      ${a.complaints.slice(0, 8).map((c) => `<li>Complaint ${escHtml(c.date)}${c.apt ? `, apt ${escHtml(c.apt)}` : ''}: ${escHtml(c.problems.join('; ') || 'details not listed')}</li>`).join('')}
    </ul>`).join('');
  return `<div style="font:15px/1.5 Arial,sans-serif;color:#111;max-width:600px">
    <div style="border-top:6px solid #111;padding-top:10px;font:800 20px Arial,sans-serif">Changes at buildings you watch</div>
    ${blocks}
    <p style="margin-top:22px"><a href="${escHtml(links.site)}">Open your Watchlist</a></p>
    <p style="color:#777;font-size:12px">From NYC public records (HPD). <a href="${escHtml(links.unsub)}">Stop these emails</a>.</p></div>`;
}

const emailConfigured = () => Boolean(process.env.RESEND_API_KEY && process.env.ALERT_FROM_EMAIL);

async function sendEmail(to, subject, html) {
  if (!emailConfigured()) return false;
  const r = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: process.env.ALERT_FROM_EMAIL, to: [to], subject, html }),
    signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`Email provider answered ${r.status}`);
  return true;
}

module.exports = { MAX_BUILDINGS, cleanBuilding, cleanEmail, fetchRecent, diff, summary, emailHtml, emailConfigured, sendEmail };
