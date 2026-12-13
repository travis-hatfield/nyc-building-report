// Affordable Housing tab: building search against HPD affordable housing data.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Affordable Housing tab ----------
// Backed by NYC Open Data's "Affordable Housing Production by Building" dataset
// (hg8x-zxpr). Note this shows the supply of affordable housing (built and
// preserved by HPD), NOT currently-open lotteries — Housing Connect itself
// doesn't publish a public API. Each project card links out to Housing
// Connect where the actual lottery listings and their deadlines live.
//
// AMI (Area Median Income) tiers per HPD's own definitions — see
// https://www.nyc.gov/site/hpd/services-and-information/area-median-income.page
const AFFORDABLE_DATASET_ID = 'hg8x-zxpr';
const AFFORDABLE_LANDING = 'https://data.cityofnewyork.us/Housing-Development/Affordable-Housing-Production-by-Building/hg8x-zxpr';

async function runAffordableSearch(){
  const boro = document.getElementById('affBorough').value;
  const bedCol = document.getElementById('affBeds').value;
  const incomeCol = document.getElementById('affIncome').value;
  const sinceYear = document.getElementById('affSinceYear').value;
  const statusEl = document.getElementById('affStatus');
  const resultsEl = document.getElementById('affResults');
  statusEl.innerHTML = '<span class="loading"><span class="spinner"></span> Searching affordable housing projects…</span>';
  resultsEl.innerHTML = '';

  // Build Socrata SoQL where clauses. Column names include leading underscores
  // for the bedroom fields (Socrata's rewrite of "1_br_units") — this quirks
  // once when composing the query and never again.
  const whereParts = [];
  if(boro) whereParts.push(`borough='${boro}'`);
  if(sinceYear) whereParts.push(`project_start_date >= '${sinceYear}-01-01T00:00:00'`);
  // "Filter by bedroom" means: only projects that have at least 1 unit of that
  // bedroom size. Similarly for income tier.
  if(bedCol) whereParts.push(`${bedCol} > 0`);
  if(incomeCol) whereParts.push(`${incomeCol} > 0`);
  const where = whereParts.length ? whereParts.join(' AND ') : '';

  const params = new URLSearchParams({
    '$order': 'project_start_date DESC',
    '$limit': '100',
    '$select': [
      'project_id','project_name','house_number','street_name','borough','postcode',
      'latitude','longitude','reporting_construction_type','project_start_date',
      'extremely_low_income_units','very_low_income_units','low_income_units','other_income_units',
      'studio_units','_1_br_units','_2_br_units','_3_br_units','_4_br_units',
      'all_counted_units','total_units'
    ].join(',')
  });
  if(where) params.set('$where', where);
  const url = `https://data.cityofnewyork.us/resource/${AFFORDABLE_DATASET_ID}.json?${params}`;

  try{
    const res = await fetch(url, {headers: socrataHeaders()});
    if(!res.ok) throw new Error(`NYC Open Data returned ${res.status}`);
    const rows = await res.json();
    // De-duplicate by project_id (the dataset lists one row per BUILDING within
    // a project, so a multi-building project would otherwise appear N times).
    // We aggregate unit counts across the project's buildings so the card shows
    // the whole project's numbers, not just one building's.
    const projectMap = new Map();
    rows.forEach(r => {
      const key = r.project_id;
      if(!projectMap.has(key)){
        projectMap.set(key, {...r, buildingCount: 1, aggregate: {
          extremely_low: Number(r.extremely_low_income_units)||0,
          very_low: Number(r.very_low_income_units)||0,
          low: Number(r.low_income_units)||0,
          other: Number(r.other_income_units)||0,
          studio: Number(r.studio_units)||0,
          br1: Number(r._1_br_units)||0,
          br2: Number(r._2_br_units)||0,
          br3: Number(r._3_br_units)||0,
          br4: Number(r._4_br_units)||0,
          total: Number(r.all_counted_units || r.total_units)||0
        }});
      } else {
        const p = projectMap.get(key);
        p.buildingCount++;
        p.aggregate.extremely_low += Number(r.extremely_low_income_units)||0;
        p.aggregate.very_low += Number(r.very_low_income_units)||0;
        p.aggregate.low += Number(r.low_income_units)||0;
        p.aggregate.other += Number(r.other_income_units)||0;
        p.aggregate.studio += Number(r.studio_units)||0;
        p.aggregate.br1 += Number(r._1_br_units)||0;
        p.aggregate.br2 += Number(r._2_br_units)||0;
        p.aggregate.br3 += Number(r._3_br_units)||0;
        p.aggregate.br4 += Number(r._4_br_units)||0;
        p.aggregate.total += Number(r.all_counted_units || r.total_units)||0;
      }
    });
    const projects = Array.from(projectMap.values());

    if(!projects.length){
      statusEl.innerHTML = `<span style="color:var(--muted);">No projects matched. Try broadening the filters.</span>`;
      return;
    }
    statusEl.innerHTML = `<span style="color:var(--muted);">${projects.length} project${projects.length===1?'':'s'} found${projects.length===100?' (showing first 100 — narrow filters for more specific results)':''}.</span>`;

    // Titlecase the ALL-CAPS project names and street names for readability
    const tc = s => String(s||'').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
    const dateStr = d => d ? new Date(d).toLocaleDateString('en-US', {year:'numeric', month:'short'}) : '—';

    resultsEl.innerHTML = `<div class="aff-project-list">${projects.map(p => {
        const addr = `${p.house_number || ''} ${tc(p.street_name || '')}`.trim();
        const fullAddr = `${addr}, ${p.borough}, NY${p.postcode ? ' ' + p.postcode : ''}`;
        const gmapsUrl = p.latitude && p.longitude
          ? `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}`;
        // Search Housing Connect for lottery listings at this project — imperfect
        // (their search takes street text, not a stable project id) but the best
        // handoff we can offer with public data alone.
        const hcSearchUrl = `https://housingconnect.nyc.gov/PublicWeb/search-results?searchText=${encodeURIComponent(addr)}`;
        const bedParts = [];
        if(p.aggregate.studio) bedParts.push(`${p.aggregate.studio} studio`);
        if(p.aggregate.br1) bedParts.push(`${p.aggregate.br1} 1BR`);
        if(p.aggregate.br2) bedParts.push(`${p.aggregate.br2} 2BR`);
        if(p.aggregate.br3) bedParts.push(`${p.aggregate.br3} 3BR`);
        if(p.aggregate.br4) bedParts.push(`${p.aggregate.br4} 4BR+`);
        const tierParts = [];
        if(p.aggregate.extremely_low) tierParts.push(`<span class="ap-tier"><span class="n">${p.aggregate.extremely_low}</span> extremely low</span>`);
        if(p.aggregate.very_low) tierParts.push(`<span class="ap-tier"><span class="n">${p.aggregate.very_low}</span> very low</span>`);
        if(p.aggregate.low) tierParts.push(`<span class="ap-tier"><span class="n">${p.aggregate.low}</span> low</span>`);
        if(p.aggregate.other) tierParts.push(`<span class="ap-tier"><span class="n">${p.aggregate.other}</span> moderate+</span>`);
        return `<div class="aff-project">
          <div class="ap-name">${esc(tc(p.project_name))}</div>
          <div class="ap-addr">${esc(addr)}, ${esc(p.borough)}</div>
          <div class="ap-meta">
            <span>${esc(p.reporting_construction_type || 'Unknown type')}</span>
            <span>Reported ${esc(dateStr(p.project_start_date))}</span>
            <span><strong>${p.aggregate.total.toLocaleString()}</strong> unit${p.aggregate.total===1?'':'s'}${p.buildingCount>1?` across ${p.buildingCount} buildings`:''}</span>
          </div>
          ${bedParts.length ? `<div class="ap-tiers">Unit mix: ${esc(bedParts.join(' · '))}</div>` : ''}
          ${tierParts.length ? `<div class="ap-tiers">Income tiers: ${tierParts.join('')}</div>` : ''}
          <div class="ap-actions">
            <a href="${esc(gmapsUrl)}" target="_blank" rel="noopener">📍 Map</a>
            <a href="${esc(hcSearchUrl)}" target="_blank" rel="noopener">Search Housing Connect ↗</a>
          </div>
        </div>`;
      }).join('')}</div>
      <p class="hint" style="margin-top:14px;">Data: HPD Affordable Housing Production by Building (<a href="${AFFORDABLE_LANDING}" target="_blank" rel="noopener">NYC Open Data ↗</a>). Reports HPD-financed affordable units, so 100% market-rate construction isn't included here. A project appearing here doesn't guarantee a currently-open lottery — check the "Search Housing Connect" link for the building.</p>`;
  }catch(e){
    statusEl.innerHTML = `<span class="err">⚠ ${esc(e.message || 'Search failed')}. NYC Open Data is intermittent; try again.</span>`;
  }
}
document.getElementById('affSearchBtn').addEventListener('click', runAffordableSearch);
