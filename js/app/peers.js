// Neighborhood comparison on the building report: where this building's open HPD
// violations rank among every building with a violation record in its neighborhood
// (NTA). Uses the same grouped queries as the Explore tab, so a later Explore search
// of that neighborhood comes from the query cache.
// Loaded as a plain script by index.html after search.js; see README.md.
"use strict";

function peerGroupParams(boro, nta, extraWhere, countAs, order){
  const base = `boro='${soql(boro)}' AND nta='${soql(nta)}'`;
  return new URLSearchParams({
    '$select': `housenumber,streetname,count(*) as ${countAs}`,
    '$where': extraWhere ? `${base} AND ${extraWhere}` : base,
    '$group': 'housenumber,streetname',
    '$order': `${countAs} ${order}`,
    '$limit': '5000'
  });
}

// mine: this building's open count. totals: every building with a violation on record.
// opens: open counts by building key. Returns null when there is nothing to compare with.
function peerStats(mine, totals, opens){
  const n = totals.length;
  if(n < 5) return null;
  const openOf = k => opens.get(k) || 0;
  const fewer = totals.filter(k => openOf(k) < mine).length;
  const more = totals.filter(k => openOf(k) > mine).length;
  const values = totals.map(openOf).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)];
  return {n, fewer, more, pctBetterThan: Math.round(fewer / n * 100), pctWorseThan: Math.round(more / n * 100), median};
}

function peerHtml(nta, mine, s){
  const tc = t => String(t).toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
  let verdict, tone;
  if(mine === 0){ verdict = `No open violations, like ${100 - s.pctWorseThan}% of buildings here.`; tone = 'good'; }
  else if(s.pctWorseThan >= 50){ verdict = `Fewer open violations than ${s.pctWorseThan}% of buildings here.`; tone = 'good'; }
  else if(s.pctBetterThan >= 75){ verdict = `More open violations than ${s.pctBetterThan}% of buildings here.`; tone = 'bad'; }
  else { verdict = `More open violations than ${s.pctBetterThan}% of buildings here.`; tone = 'warn'; }
  // Marker position: share of buildings with fewer open violations, nudged to the middle of ties.
  const pos = Math.min(98, Math.max(2, (s.fewer + (s.n - s.fewer - s.more) / 2) / s.n * 100));
  return `<div class="peer-compare ${tone}">
      <p class="peer-title">Compared with ${s.n.toLocaleString()} buildings in ${esc(tc(nta))}</p>
      <div class="peer-strip" role="img" aria-label="${esc(verdict)}">
        <span class="peer-marker" style="left:${pos}%"></span>
      </div>
      <div class="peer-ends"><span>Fewest open violations</span><span>Most</span></div>
      <p class="peer-verdict"><b>${mine.toLocaleString()}</b> open here, typical building: <b>${s.median.toLocaleString()}</b>. ${esc(verdict)}</p>
    </div>`;
}

async function renderPeerComparison(search){
  const slot = document.getElementById('gradeCanvasPeers');
  const rows = search?.resultsByKey?.violations?.rows || [];
  const withNta = rows.find(r => r.nta && r.housenumber && r.streetname);
  if(!slot || !withNta) return;
  const boro = withNta.boro || search.borough;
  const key = r => `${r.housenumber}|${r.streetname}`;
  try{
    const [totalRes, openRes] = await Promise.all([
      socrataGet('wvxf-dwi5', peerGroupParams(boro, withNta.nta, '', 'total', 'ASC')),
      socrataGet('wvxf-dwi5', peerGroupParams(boro, withNta.nta, `violationstatus='Open'`, 'open', 'DESC'))
    ]);
    if(search !== currentSearch) return; // a newer report replaced this one
    const opens = new Map(openRes.rows.map(r => [key(r), Number(r.open) || 0]));
    const mine = opens.get(key(withNta)) || 0;
    const stats = peerStats(mine, totalRes.rows.map(key), opens);
    if(stats) slot.innerHTML = peerHtml(withNta.nta, mine, stats);
  }catch(_){ /* optional extra; the report is complete without it */ }
}
