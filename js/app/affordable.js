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
// One row per building. The whole dataset since 2015 is under 9,000 rows.
const AFFORDABLE_ROW_LIMIT = 10000;
const AFFORDABLE_PAGE = 60; // project cards added at a time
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
    '$limit': String(AFFORDABLE_ROW_LIMIT),
    '$select': [
      'project_id','project_name','house_number','street_name','borough','postcode',
      'latitude','longitude','reporting_construction_type','project_start_date',
      'extremely_low_income_units','very_low_income_units','low_income_units','other_income_units',
      'studio_units','_1_br_units','_2_br_units','_3_br_units','_4_br_units',
      'all_counted_units','total_units'
    ].join(',')
  });
  if(where) params.set('$where', where);

  try{
    // socrataGet adds the timeout and the same-session cache (switching filters back is instant).
    const {rows} = await socrataGet(AFFORDABLE_DATASET_ID, params);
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
    const capped = rows.length >= AFFORDABLE_ROW_LIMIT;
    statusEl.innerHTML = `<span style="color:var(--muted);">${projects.length.toLocaleString()}${capped ? '+' : ''} project${projects.length===1?'':'s'} found, newest first.${capped ? ' There are more than this page can load, so narrow the filters for full totals.' : ''}</span>`;

    // Titlecase the ALL-CAPS project names and street names for readability
    const tc = s => String(s||'').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase());
    const dateStr = d => d ? new Date(d).toLocaleDateString('en-US', {year:'numeric', month:'short'}) : '—';

    const cardHtml = p => {
        const addr = `${p.house_number || ''} ${tc(p.street_name || '')}`.trim();
        const fullAddr = `${addr}, ${p.borough}, NY${p.postcode ? ' ' + p.postcode : ''}`;
        const gmapsUrl = p.latitude && p.longitude
          ? `https://www.google.com/maps/search/?api=1&query=${p.latitude},${p.longitude}`
          : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(fullAddr)}`;
        // Search Housing Connect for lottery listings at this project — imperfect
        // (their search takes street text, not a stable project id) but the best
        // handoff we can offer with public data alone.
        const hcSearchUrl = `https://housingconnect.nyc.gov/PublicWeb/search-results?searchText=${encodeURIComponent(addr)}`;
        return `<div class="aff-project">
          <div class="ap-name">${esc(tc(p.project_name))}</div>
          <div class="ap-addr">${esc(addr)}, ${esc(p.borough)}</div>
          <div class="ap-meta">
            <span>${esc(p.reporting_construction_type || 'Unknown type')}</span>
            <span>Reported ${esc(dateStr(p.project_start_date))}</span>
            <span><strong>${p.aggregate.total.toLocaleString()}</strong> unit${p.aggregate.total===1?'':'s'}${p.buildingCount>1?` across ${p.buildingCount} buildings`:''}</span>
          </div>
          ${affMixBar('Income tiers', AFF_TIERS, p.aggregate)}
          ${affMixBar('Unit mix', AFF_BEDS, p.aggregate)}
          <div class="ap-actions">
            <a href="${esc(gmapsUrl)}" target="_blank" rel="noopener">📍 Map</a>
            <a href="${esc(hcSearchUrl)}" target="_blank" rel="noopener">Search Housing Connect ↗</a>
          </div>
        </div>`;
      };
    resultsEl.innerHTML = `${affSummaryHtml(projects)}<div class="aff-project-list"></div>
      <div class="actions"><button type="button" class="secondary aff-more"></button></div>
      <p class="hint" style="margin-top:14px;">Data: HPD Affordable Housing Production by Building (<a href="${AFFORDABLE_LANDING}" target="_blank" rel="noopener">NYC Open Data ↗</a>). Reports HPD-financed affordable units, so 100% market-rate construction isn't included here. A project appearing here doesn't guarantee a currently-open lottery — check the "Search Housing Connect" link for the building.</p>`;
    const listEl = resultsEl.querySelector('.aff-project-list');
    const moreBtn = resultsEl.querySelector('.aff-more');
    let shown = 0;
    const showMore = () => {
      listEl.insertAdjacentHTML('beforeend', projects.slice(shown, shown + AFFORDABLE_PAGE).map(cardHtml).join(''));
      shown = Math.min(shown + AFFORDABLE_PAGE, projects.length);
      moreBtn.hidden = shown >= projects.length;
      moreBtn.textContent = `Show more (${shown.toLocaleString()} of ${projects.length.toLocaleString()} shown)`;
    };
    moreBtn.addEventListener('click', showMore);
    showMore();
  }catch(e){
    statusEl.innerHTML = `<span class="err">⚠ ${esc(e.message || 'Search failed')}. NYC Open Data is intermittent; try again.</span>`;
  }
}
// Stacked bars for the income-tier and bedroom mix, in subway line colors.
const AFF_TIERS = [
  {k:'extremely_low', label:'Extremely low', color:'var(--line-red)'},
  {k:'very_low',      label:'Very low',      color:'var(--line-orange)'},
  {k:'low',           label:'Low',           color:'var(--line-yellow)'},
  {k:'other',         label:'Moderate+',     color:'var(--line-blue)'}
];
const AFF_BEDS = [
  {k:'studio', label:'Studio', color:'var(--line-purple)'},
  {k:'br1',    label:'1 BR',   color:'var(--line-blue)'},
  {k:'br2',    label:'2 BR',   color:'var(--line-green)'},
  {k:'br3',    label:'3 BR',   color:'var(--line-orange)'},
  {k:'br4',    label:'4 BR+',  color:'var(--line-red)'}
];
function affMixBar(title, parts, agg){
  const items = parts.map(x => ({...x, n: agg[x.k] || 0})).filter(x => x.n);
  const sum = items.reduce((t, x) => t + x.n, 0);
  if(!sum) return '';
  return `<div class="ap-mix">
      <div class="ap-mix-title">${esc(title)}</div>
      <div class="tr-split ap-mix-bar" role="img" aria-label="${esc(title)}: ${items.map(x => `${x.label} ${x.n}`).join(', ')}">
        ${items.map(x => `<span style="width:${x.n / sum * 100}%;background:${x.color}" title="${esc(x.label)}: ${x.n}"></span>`).join('')}
      </div>
      <div class="tr-legend">${items.map(x => `<span><i style="background:${x.color}"></i>${esc(x.label)} <b>${x.n.toLocaleString()}</b></span>`).join('')}</div>
    </div>`;
}
// Totals across every project in the results, shown above the cards.
function affSummaryHtml(projects){
  const agg = {};
  [...AFF_TIERS, ...AFF_BEDS].forEach(x => { agg[x.k] = projects.reduce((t, p) => t + (p.aggregate[x.k] || 0), 0); });
  const total = projects.reduce((t, p) => t + p.aggregate.total, 0);
  const deep = (agg.extremely_low || 0) + (agg.very_low || 0);
  const family = (agg.br2 || 0) + (agg.br3 || 0) + (agg.br4 || 0);
  const pct = n => total ? `${Math.round(n / total * 100)}%` : '0%';
  return `<div class="card aff-summary">
      <div class="summary-grid">
        ${statCard(projects.length.toLocaleString(), 'Projects')}
        ${statCard(total.toLocaleString(), 'Affordable units')}
        ${statCard(pct(deep), 'For extremely or very low income')}
        ${statCard(pct(family), '2 bedrooms or more')}
      </div>
      <div class="aff-summary-bars">
        ${affMixBar('Income tiers, all results', AFF_TIERS, agg)}
        ${affMixBar('Unit mix, all results', AFF_BEDS, agg)}
      </div>
    </div>`;
}

document.getElementById('affSearchBtn').addEventListener('click', runAffordableSearch);
