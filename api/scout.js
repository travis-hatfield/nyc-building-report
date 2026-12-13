// Vercel serverless function: GET /api/scout
// Reads the "Saved apartments" tab of the Daily apartment scout Google Sheet
// (the scheduled run that searches StreetEasy writes there; rows you check
// "Save?" on are synced into this tab). The sheet must be shared as "Anyone
// with the link can view". Set SCOUT_SHEET_ID in Vercel to override the id.
const SHEET_ID = process.env.SCOUT_SHEET_ID || '19_xzTrwy8S4NC0fyKZz9uy_zmpPHm7jX815hVrBVMcM';
const TAB = process.env.SCOUT_SHEET_TAB || 'Saved apartments';

function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { cur += '"'; i++; }
      else if (ch === '"') q = false;
      else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(cur); cur = ''; }
    else if (ch === '\n') { row.push(cur); rows.push(row); row = []; cur = ''; }
    else if (ch !== '\r') cur += ch;
  }
  if (cur || row.length) { row.push(cur); rows.push(row); }
  return rows;
}

async function fetchTab(tab, extra = '') {
  const url = `https://docs.google.com/spreadsheets/d/${SHEET_ID}/gviz/tq?tqx=out:csv&sheet=${encodeURIComponent(tab)}${extra}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(8000) });
  const text = await r.text();
  if (!r.ok || /^\s*<(!doctype|html)/i.test(text)) return null;
  return parseCsv(text);
}

// Daily tabs are named like "Oct 4, 2026" (Pacific). Google serves the first
// sheet when a tab name doesn't exist, so a daily tab is recognised by its date
// in A1 and its Address and URL headers. Columns are fixed by the scout task.
const DAILY = { score: 2, address: 3, unit: 4, beds: 5, price: 6, net: 8, dom: 9, concession: 10,
  sqft: 11, elevator: 12, cats: 13, dishwasher: 14, wd: 15, link: 17, priceChange: 18, flag: 19, hood: 1 };

async function fetchLatestDaily() {
  const fmt = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', month: 'short', day: 'numeric', year: 'numeric' });
  for (let back = 0; back < 8; back++) {
    const name = fmt.format(new Date(Date.now() - back * 86400000));
    // headers=0 stops Google merging the three title rows into one.
    const rows = await fetchTab(name, '&headers=0');
    if (!rows || (rows[0] && rows[0][0]) !== name) continue;
    const hi = rows.findIndex((r) => /address/i.test(r[DAILY.address] || '') && /url/i.test(r[DAILY.link] || ''));
    if (hi >= 0) return { rows: rows.slice(hi + 1), name };
  }
  return null;
}

const num = (s) => { const n = Number(String(s).replace(/[^0-9.]/g, '')); return s && n ? n : null; };
const safeLink = (s) => (/^https:\/\/(www\.)?streeteasy\.com\//.test(s) ? s : null);

function parseDaily({ rows, name }) {
  return rows.filter((r) => r[DAILY.address]).map((r) => {
    const get = (k) => (r[DAILY[k]] || '').trim();
    const price = num(get('price'));
    return {
      neighborhood: get('hood'), address: get('address'), unit: get('unit').replace(/^'/, ''),
      beds: get('beds'), price, netEffective: num(get('net')) || price, score: num(get('score')),
      sqft: num(get('sqft')), washerDryer: get('wd'), cats: get('cats'), elevator: get('elevator'),
      dishwasher: get('dishwasher'), daysOnMarket: get('dom'), concession: get('concession'),
      priceChange: get('priceChange'), flag: get('flag'), link: safeLink(get('link')),
      notes: '', dateFound: name,
    };
  });
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'public, s-maxage=60, max-age=30');
  try {
    const latest = req.query && req.query.tab === 'latest';
    if (latest) {
      const d = await fetchLatestDaily();
      return res.status(200).json(d ? parseDaily(d) : []);
    }
    const rows = await fetchTab(TAB);
    if (!rows) {
      res.setHeader('Cache-Control', 'no-store');
      return res.status(502).json({ error: 'Sheet not readable. Share it as "Anyone with the link can view".' });
    }
    const hi = rows.findIndex((r) => r.some((c) => /^neighborhood$/i.test(c.trim())));
    if (hi < 0) return res.status(200).json([]);
    const head = rows[hi].map((h) => h.trim().toLowerCase());
    const col = (re) => head.findIndex((h) => re.test(h));
    const ix = {
      hood: col(/^neighborhood/), addr: col(/^address/), unit: col(/^unit/), beds: col(/^beds/),
      price: col(/^monthly price|^price/), net: col(/^net effective/), sqft: col(/^sq ?ft/),
      wd: col(/w\/d/), dom: col(/days on market/), link: col(/streeteasy link|^link/),
      notes: col(/^notes/), found: col(/date found/), status: col(/^status/), cats: col(/^cats/),
    };
    const get = (r, k) => (ix[k] >= 0 ? (r[ix[k]] || '').trim() : '');
    const out = rows.slice(hi + 1).filter((r) => get(r, 'addr')).map((r) => ({
      neighborhood: get(r, 'hood'), address: get(r, 'addr'), unit: get(r, 'unit').replace(/^'/, ''),
      beds: get(r, 'beds'), price: num(get(r, 'price')), netEffective: num(get(r, 'net')),
      sqft: num(get(r, 'sqft')), washerDryer: get(r, 'wd'), daysOnMarket: get(r, 'dom'),
      link: safeLink(get(r, 'link')), cats: get(r, 'cats'),
      notes: get(r, 'notes'), dateFound: get(r, 'found'), status: get(r, 'status'),
    }));
    res.status(200).json(out);
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: e.message || 'Scout sheet unavailable' });
  }
};
