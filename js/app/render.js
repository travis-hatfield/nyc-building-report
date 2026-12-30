// Report rendering: section and table builders, stat cards, badges, gauges and the loading screen.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Rendering ----------
// click = {scope, attr, value} — scope is the dataset key (matches #sec-{scope}),
// attr/value select which <tr data-{attr}="{value}"> rows stay visible.
// Omit attr/value (just {scope}) to make the card a "clear filter / show all" card.
function statCard(n, label, tone, click){
  if(click){
    const attrPart = click.attr ? ` data-attr="${esc(click.attr)}"` : '';
    const valuePart = click.value !== undefined ? ` data-value="${esc(click.value)}"` : '';
    return `<div class="stat ${tone||''} clickable" role="button" tabindex="0" aria-pressed="false" data-scope="${esc(click.scope)}"${attrPart}${valuePart}><div class="n">${n}</div><div class="l">${esc(label)}</div></div>`;
  }
  return `<div class="stat ${tone||''}"><div class="n">${n}</div><div class="l">${esc(label)}</div></div>`;
}
// ---------- Visual helpers: icon badges + score gauges (2026 visual refresh) ----------
// Wraps an existing <div class="section-title">...</div> string with a
// colored icon chip. Deliberately wraps rather than injecting into
// .section-title itself, so the existing eyebrow-label stacking CSS never
// has to change — this only adds a sibling element around it.
function cardHead(emoji, hue, sectionTitleHtml){
  return `<div class="card-head"><span class="icon-badge hue-${hue}" aria-hidden="true">${emoji}</span>${sectionTitleHtml}</div>`;
}

// A circular SVG progress ring — used for both the Building Grade and each
// Livability Score category. `pct` is 0-100. `size`/`stroke` in px.
// `centerHtml` is raw SVG (text/tspan) placed at the ring's center.
// `label`, when given, is read out by screen readers in place of the drawing;
// without one the ring is hidden from them (its numbers are shown elsewhere).
function scoreRingSvg(pct, size, stroke, centerHtml, label){
  const r = (size - stroke) / 2;
  const c = size / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - Math.max(0, Math.min(100, pct)) / 100);
  const a11y = label ? `role="img" aria-label="${esc(label)}"` : 'aria-hidden="true"';
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" ${a11y}>
      <circle class="gauge-track" cx="${c}" cy="${c}" r="${r}" stroke-width="${stroke}"></circle>
      <circle class="gauge-fill" cx="${c}" cy="${c}" r="${r}" stroke-width="${stroke}"
        stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"></circle>
      ${centerHtml}
    </svg>`;
}

// Simple flat-color NYC skyline silhouette (a handful of rounded-rect
// "buildings" of varying height, a couple of window-grid accents on the
// tallest two) — inline SVG, currentColor-themed, no external image
// request, no licensing/attribution concerns. Sits behind the report hero
// at low opacity as decorative texture, not a literal building photo.
function heroSkylineSvg(){
  return `<svg class="hero-skyline" viewBox="0 0 800 220" preserveAspectRatio="xMidYMax slice" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
      <rect x="0"   y="140" width="55" height="80" rx="3" fill="currentColor"/>
      <rect x="60"  y="100" width="45" height="120" rx="3" fill="currentColor"/>
      <rect x="112" y="150" width="38" height="70" rx="3" fill="currentColor"/>
      <rect x="156" y="70"  width="50" height="150" rx="3" fill="currentColor"/>
      <rect x="212" y="120" width="42" height="100" rx="3" fill="currentColor"/>
      <rect x="260" y="40"  width="34" height="180" rx="3" fill="currentColor"/>
      <rect x="300" y="95"  width="55" height="125" rx="3" fill="currentColor"/>
      <rect x="360" y="10"  width="40" height="210" rx="3" fill="currentColor"/>
      <rect x="405" y="130" width="46" height="90" rx="3" fill="currentColor"/>
      <rect x="456" y="60"  width="36" height="160" rx="3" fill="currentColor"/>
      <rect x="497" y="105" width="50" height="115" rx="3" fill="currentColor"/>
      <rect x="552" y="30"  width="42" height="190" rx="3" fill="currentColor"/>
      <rect x="599" y="145" width="44" height="75" rx="3" fill="currentColor"/>
      <rect x="648" y="85"  width="38" height="135" rx="3" fill="currentColor"/>
      <rect x="691" y="115" width="52" height="105" rx="3" fill="currentColor"/>
      <rect x="748" y="150" width="52" height="70" rx="3" fill="currentColor"/>
      <!-- window-grid texture on the two tallest towers, cut out via lower opacity rects -->
      <g fill="var(--panel)" opacity=".5">
        ${Array.from({length:8}).map((_,i)=>`<rect x="366" y="${22+i*22}" width="28" height="10" rx="1"/>`).join('')}
        ${Array.from({length:7}).map((_,i)=>`<rect x="558" y="${40+i*22}" width="30" height="10" rx="1"/>`).join('')}
      </g>
    </svg>`;
}

function sourceLinks(landing, queryUrl){
  return `<div class="src-links">
      <a href="${landing}" target="_blank" rel="noopener">Open dataset on NYC Open Data ↗</a>
      <a href="${queryUrl}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a>
    </div>`;
}
function loadingBlock(label){
  // Skeleton shimmer — closer to what modern apps do than a spinner + text.
  // Reads as "the shape of what's coming" while the query runs, which is
  // much less anxious than a spinner that gives no size hint. The label is
  // kept in a small caption above the bones so power users can still tell
  // which section is which while everything's loading.
  return `<div class="skel-block" role="status" aria-label="Loading ${esc(label)}">
      <div class="skel-caption"><span class="spinner"></span> Loading ${esc(label)}…</div>
      <div class="skel-row skel-w-70"></div>
      <div class="skel-row skel-w-95"></div>
      <div class="skel-row skel-w-85"></div>
      <div class="skel-row skel-w-60"></div>
    </div>`;
}

// ---------- A little something to look at while ~9 API calls settle ----------
const NYC_FUN_FACTS = [
  "NYC's building code has required a certificate of occupancy since 1938 — before that, \"is this legal\" was more of a suggestion.",
  'The Dakota, the Ansonia, and thousands of unremarkable walk-ups all sit in the same HPD violation database you\'re querying right now.',
  "\"Cold water flat\" was a real, legal listing category in NYC into the 1970s — no hot water included.",
  'Rent stabilization covers roughly 1 million NYC apartments — nearly half of the city\'s rental units.',
  'A single NYC "Class C" violation means immediately hazardous — think no heat in winter, not just a chipped tile.',
  "NYC's 311 system fields well over 2 million service requests a year — you're searching the same pipeline.",
  'Basement and cellar apartments have their own legal distinction in NYC — cellars (mostly below curb level) are far more restricted than basements.',
  'The oldest surviving building lot records in NYC property data go back to Dutch-era street grids in Lower Manhattan.',
  'A building can be beautiful on StreetEasy and have a decade of open violations at the same time — that\'s the entire reason this site exists.',
  'NYC has roughly 1 million buildings on file with the Department of Finance — this search is one tiny slice of that.',
  'Multiple Dwelling Law requires buildings with 3+ units to register with HPD annually — that registration is one of the datasets behind this report.',
  '"Railroad apartment" — rooms in a row with no hallway — is a real NYC floor-plan term, born from tenement-era construction economics.'
];
let funFactTimer = null;
function startFunFactTicker(){
  const el = document.getElementById('searchFunFact');
  if(!el) return;
  let i = Math.floor(Math.random() * NYC_FUN_FACTS.length);
  const show = () => { el.textContent = `💡 ${NYC_FUN_FACTS[i]}`; i = (i + 1) % NYC_FUN_FACTS.length; };
  show();
  el.hidden = false;
  clearInterval(funFactTimer);
  funFactTimer = setInterval(show, 3500);
}
function stopFunFactTicker(){
  clearInterval(funFactTimer);
  funFactTimer = null;
  const el = document.getElementById('searchFunFact');
  if(el) el.hidden = true;
}
// retryKey is optional — when given (currently only the DATASETS.map loop
// passes one), adds a Retry button that re-fetches just that one section
// instead of forcing the user back through a whole new address search over
// what's often just a transient rate-limit or network blip.
function errBlock(msg, retryKey){
  const retryHtml = retryKey ? ` <button type="button" class="secondary" style="padding:4px 10px; font-size:0.8rem;" data-retry-key="${esc(retryKey)}">🔄 Retry</button>` : '';
  return `<div class="err">⚠ Couldn't load this dataset (${esc(msg)}). Try the source link above to check manually.${retryHtml}</div>`;
}
// If a fetch returns exactly `limit` rows, there may be more we didn't see — the
// stat cards above are computed only from what was fetched, so say so plainly rather
// than silently under-reporting a busy building's true violation/complaint count.
function truncationWarning(ds){
  return `<p class="hint" style="color:var(--warn);">⚠️ Hit the ${ds.limit.toLocaleString()}-record fetch cap for this building — there may be more ${ds.label.toLowerCase()} than shown here, and the counts above could undercount the true total. Use "View raw query results" to check the full history.</p>`;
}
function statusCell(closed, text){
  return `<td class="${closed?'status-closed':'status-open'}">${esc(text)}</td>`;
}
function dataAttrs(obj){
  return Object.entries(obj||{}).map(([k,v]) => v==null ? '' : ` data-${k}="${esc(v)}"`).join('');
}

// Registry of {dateField, buildOpts} per section scope, populated the first time
// each section renders — lets the single delegated year-filter change handler
// (bound once, near the other resultsEl listeners) rebuild any section's stats/
// table from a filtered row subset without every render* function needing its
// own bespoke change listener.
const sectionRebuilders = {};

// Wraps renderSection with a "Show from year" dropdown, for any list-of-cases
// section where older rows just add noise (311 requests, complaints, permits,
// etc.). buildOpts(rows) must return the same opts renderSection expects,
// recomputed from whichever row subset is currently in view — this matters
// because per-category stat counts (e.g. "Noise: 12") need to reflect the
// filtered set, not the full history.
function renderFilterableSection(rows, dateField, buildOpts){
  const opts = buildOpts(rows);
  sectionRebuilders[opts.scope] = {dateField, buildOpts};
  datasetRowsCache[opts.scope] = rows;
  if(!rows.length) return `<p class="empty">${opts.emptyMsg}</p>`;

  const {min: minYear, max: maxYear} = getYearRange(rows, r => r[dateField]);
  let yearFilterHtml = '';
  if(maxYear > minYear){
    let yearOptions = '';
    for(let y = maxYear; y >= minYear; y--){
      yearOptions += `<option value="${y}"${y === minYear ? ' selected' : ''}>${y} onwards</option>`;
    }
    yearFilterHtml = `<div class="field" style="max-width:220px; margin-bottom:12px;">
        <label for="${opts.scope}YearFilter">Show from</label>
        <select id="${opts.scope}YearFilter" data-year-scope="${opts.scope}">${yearOptions}</select>
      </div>`;
  }
  return `${yearFilterHtml}<div id="${opts.scope}Dynamic">${renderSection(rows, opts)}</div>`;
}

// Shared shape for every "stat cards + table" section: a summary-grid of clickable
// stats, an optional plain-English note, then the rows themselves (collapsed behind
// a <details> for long lists, capped at 150 and scroll-boxed so one huge table can't
// blow out the whole card).
//   opts: {emptyMsg, scope, noun, stats?, note?, headers, rowFn, collapsible?, scrollTable?, linkFn?}
//   rowFn(row) => {attrs, cells}  — attrs become <tr data-*>, cells are pre-built <td> strings
//   linkFn(row) => url|null — when present, adds a trailing "Details ↗" link column
function renderSection(rows, opts){
  if(!rows.length) return `<p class="empty">${opts.emptyMsg}</p>`;
  const statsHtml = (opts.stats && opts.stats.length)
    ? `<div class="summary-grid">${opts.stats.map(s => statCard(s.n, s.label, s.tone, {scope:opts.scope, attr:s.attr, value:s.value})).join('')}</div>`
    : '';
  const noteHtml = opts.note ? `<p class="hint">${opts.note}</p>` : '';
  const headers = opts.linkFn ? [...opts.headers, ''] : opts.headers;
  const bodyRows = rows.slice(0,150).map(r => {
    const {attrs, cells} = opts.rowFn(r);
    const allCells = opts.linkFn
      ? [...cells, (() => {
          const url = opts.linkFn(r);
          return url ? `<td><a href="${esc(url)}" target="_blank" rel="noopener">Details ↗</a></td>` : '<td></td>';
        })()]
      : cells;
    return `<tr${dataAttrs(attrs)}>${allCells.join('')}</tr>`;
  }).join('');
  let tableHtml = `<table><thead><tr>${headers.map(h=>`<th>${h}</th>`).join('')}</tr></thead><tbody>${bodyRows}</tbody></table>`;
  if(opts.scrollTable) tableHtml = `<div class="table-scroll">${tableHtml}</div>`;
  const body = opts.collapsible === false
    ? tableHtml
    : `<details><summary>Show ${rows.length} individual ${opts.noun}${rows.length===1?'':'s'}</summary>${tableHtml}</details>`;
  return statsHtml + noteHtml + body;
}

// Plain-English summary paragraph — regenerated from whatever row set is
// currently in view (full history or year-filtered), never hand-written per
// building.
function buildViolationsSummary(rows){
  const total = rows.length;
  const open = rows.filter(r=>r.violationstatus==='Open');
  const classC = open.filter(r=>r.class==='C');
  const years = rows.map(r=>getYear(r.novissueddate||r.inspectiondate)).filter(Boolean);
  const earliest = years.length ? Math.min(...years) : null;
  let s = `This building has <b>${total}</b> recorded violation${total===1?'':'s'}${earliest ? ` since ${earliest}` : ''}. `;
  if(open.length === 0){
    s += `<b>None are currently open</b> — every one on file has been closed, dismissed, or certified corrected.`;
  } else {
    s += `<b>${open.length}</b> ${open.length===1?'is':'are'} still <b>open</b>`;
    s += classC.length ? `, including <b>${classC.length}</b> at the most serious tier (Class C).` : `, none at the most serious tier (Class C).`;
  }
  return s;
}

// Renders everything that changes when the year filter changes: the
// summary paragraph and table. The building's one grade is at the top of the report. Called on first render and again (replacing
// #violationsCfDynamic in place) on every year-select change — the <select>
// itself is never destroyed, so its focus/scroll position survives.
function violationsCfDynamicHtml(filteredRows){
  if(!filteredRows.length){
    return `<p class="empty">No violations on file in this range.</p>`;
  }
  const rowsHtml = filteredRows.slice(0,150).map(r => {
    const cls = r.class || '—';
    const isOpen = r.violationstatus === 'Open';
    const statusText = r.currentstatus || r.violationstatus || '—';
    const descRaw = r.novdescription || '';
    return `<tr>
        <td class="cf-mono">${fmtDate(r.novissueddate||r.inspectiondate)}</td>
        <td><span class="cf-term" tabindex="0" data-explain="${esc(explainViolationClass(r.class))}">${esc(cls)}</span></td>
        <td class="${isOpen ? 'cf-status-open' : 'cf-status-closed'}"><span class="cf-term" tabindex="0" data-explain="${esc(explainViolationStatus(r.violationstatus||r.currentstatus))}">${esc(statusText)}</span></td>
        <td><span class="cf-term" tabindex="0" data-explain="${esc(explainViolationDescription(descRaw, r.class))}">${esc(descRaw).slice(0,200)}</span></td>
      </tr>`;
  }).join('');

  const truncNote = filteredRows.length > 150
    ? `<p class="hint">Showing the first 150 of ${filteredRows.length} — use the raw query link below for the rest.</p>` : '';

  return `
      <p class="cf-summary">${buildViolationsSummary(filteredRows)}</p>
      <h4>Violations on file</h4>
      <div class="table-scroll"><table>
        <thead><tr><th>Issued</th><th>Class</th><th>Status</th><th>Description</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table></div>
      ${truncNote}
    `;
}

function renderViolations(rows){
  if(!rows.length) return `<p class="empty">No HPD housing code violations found for this address/borough combination.</p>`;
  datasetRowsCache['violations'] = rows;

  const {min: minYear, max: maxYear} = getYearRange(rows, r => r.novissueddate || r.inspectiondate);
  let yearOptions = '';
  for(let y = maxYear; y >= minYear; y--){
    yearOptions += `<option value="${y}"${y === minYear ? ' selected' : ''}>${y} onwards</option>`;
  }
  const yearFilterHtml = maxYear > minYear ? `
      <div class="cf-yearfield">
        <label for="violationYearFilter">Show violations from</label>
        <select id="violationYearFilter">${yearOptions}</select>
      </div>` : '';

  return `<div class="case-file">
      ${yearFilterHtml}
      <div id="violationsCfDynamic">${violationsCfDynamicHtml(rows)}</div>
    </div>`;
}

function renderHpdComplaints(rows){
  return renderFilterableSection(rows, 'received_date', filteredRows => {
    const cats = {};
    filteredRows.forEach(r=>{ const c=r.major_category||'Other'; cats[c]=(cats[c]||0)+1; });
    const top = Object.entries(cats).sort((a,b)=>b[1]-a[1]).slice(0,5);
    return {
      emptyMsg:'No HPD housing complaints found for this address/borough combination.',
      scope:'hpdComplaints', noun:'complaint',
      stats:[{n:filteredRows.length, label:'Total complaints'}, ...top.map(([c,n])=>({n, label:c, attr:'category', value:c}))],
      headers:['Received','Category','Status'],
      rowFn: r => {
        const closed = isClosed(r.complaint_status||r.problem_status);
        return {
          attrs:{category:r.major_category||'Other'},
          cells:[
            `<td>${fmtDate(r.received_date)}</td>`,
            `<td>${esc(r.major_category)}${r.minor_category?' — '+esc(r.minor_category):''}</td>`,
            statusCell(closed, r.complaint_status||r.problem_status||'—')
          ]
        };
      }
    };
  });
}

function renderBedbugs(rows){
  return renderFilterableSection(rows, 'filing_date', filteredRows => {
  const confirmed = filteredRows.filter(r=>Number(r.infested_dwelling_unit_count)>0);
  return {
    emptyMsg:'No bedbug filings found for this building. (Owners must file this report annually — a lack of filings does not guarantee a bedbug-free history.)',
    scope:'bedbugs', collapsible:false,
    stats:[
      {n:filteredRows.length, label:'Filing periods on record'},
      {n:confirmed.length, label:'Periods with reported bedbugs', tone:confirmed.length>0?'bad':'good', attr:'infested', value:'yes'}
    ],
    headers:['Filing period','Filed','Infested units','Re-infested units'],
    rowFn: r => {
      const infested = Number(r.infested_dwelling_unit_count)||0;
      return {
        attrs:{infested: infested>0?'yes':'no'},
        cells:[
          `<td>${fmtDate(r.filing_period_start_date)} – ${fmtDate(r.filling_period_end_date)}</td>`,
          `<td>${fmtDate(r.filing_date)}</td>`,
          statusCell(infested===0, infested),
          `<td>${esc(r.re_infested_dwelling_unit||0)}</td>`
        ]
      };
    }
  };
  });
}

// Rows currently on screen for the DOB Complaints table, keyed by index — lets the
// click-to-expand handler look up full record detail without re-fetching.
let dobComplaintRows = [];
let dispositionCodesPromise = null;
function getDispositionCodes(){
  if(!dispositionCodesPromise){
    dispositionCodesPromise = socrataGet('6v9u-ndjg', new URLSearchParams({'$limit':'300'}))
      .then(({rows}) => Object.fromEntries(rows.map(r => [r.code, r.disposition])))
      .catch(() => ({}));
  }
  return dispositionCodesPromise;
}

function buildDobSummary(rows){
  const total = rows.length;
  const open = rows.filter(r=>!isClosed(r.status));
  const years = rows.map(r=>getYear(r.date_entered)).filter(Boolean);
  const earliest = years.length ? Math.min(...years) : null;
  let s = `This building has <b>${total}</b> recorded DOB complaint${total===1?'':'s'}${earliest ? ` since ${earliest}` : ''}. `;
  s += open.length === 0
    ? `<b>All are marked closed</b> in DOB's system.`
    : `<b>${open.length}</b> ${open.length===1?'is':'are'} still <b>open</b>.`;
  return s;
}

// Renders everything that changes when the year filter changes. Also keeps
// dobComplaintRows in sync with exactly what's on screen — toggleDobDetail
// indexes into that array by the clicked row's data-idx, so as long as the
// array we set here matches the rows we just rendered (same order, same
// subset), the click-to-expand lookup stays correct without any separate
// show/hide-by-CSS bookkeeping.
function dobComplaintsCfDynamicHtml(filteredRows){
  if(!filteredRows.length){
    return `<p class="empty">No DOB complaints on file in this range.</p>`;
  }
  dobComplaintRows = filteredRows;

  const rowsHtml = filteredRows.slice(0,150).map((r,i) => {
    const closed = isClosed(r.status);
    const plainCategory = DOB_COMPLAINT_CATEGORIES[r.complaint_category];
    const categoryLabel = `${r.complaint_category || '—'}${plainCategory ? ' — ' + plainCategory : ''}`;
    return `<tr class="expandable" data-idx="${i}" tabindex="0" aria-expanded="false">
        <td style="color:var(--cf-muted);">▸</td>
        <td class="cf-mono">${fmtDate(r.date_entered)}</td>
        <td><span class="cf-term" tabindex="0" data-explain="${esc(explainDobComplaint(r.complaint_category, plainCategory))}">${esc(categoryLabel)}</span></td>
        <td class="${closed ? 'cf-status-closed' : 'cf-status-open'}"><span class="cf-term" tabindex="0" data-explain="${esc(explainDobStatus(r.status))}">${esc(r.status || '—')}</span></td>
      </tr>`;
  }).join('');

  const truncNote = filteredRows.length > 150
    ? `<p class="hint">Showing the first 150 of ${filteredRows.length} — use the raw query link below for the rest.</p>` : '';

  return `
      <p class="cf-summary">${buildDobSummary(filteredRows)}</p>
      <h4>DOB complaints on file</h4>
      <p class="hint" style="margin-top:-4px;">Click a row for the full complaint detail.</p>
      <div class="table-scroll"><table>
        <thead><tr><th></th><th>Entered</th><th>Category</th><th>Status</th></tr></thead>
        <tbody>${rowsHtml}</tbody>
      </table></div>
      ${truncNote}
    `;
}

// Bespoke (not renderSection) because rows are click-to-expand and need the decoded
// category inline — see toggleDobDetail/dobDetailRowHtml below.
function renderDobComplaints(rows){
  if(!rows.length) return '<p class="empty">No DOB building complaints found. Note: this dataset has no borough field, so double-check the source link if the street name is common.</p>';
  datasetRowsCache['dobComplaints'] = rows;

  const {min: minYear, max: maxYear} = getYearRange(rows, r => r.date_entered);
  let yearOptions = '';
  for(let y = maxYear; y >= minYear; y--){
    yearOptions += `<option value="${y}"${y === minYear ? ' selected' : ''}>${y} onwards</option>`;
  }
  const yearFilterHtml = maxYear > minYear ? `
      <div class="cf-yearfield">
        <label for="dobYearFilter">Show complaints from</label>
        <select id="dobYearFilter">${yearOptions}</select>
      </div>` : '';

  return `<div class="case-file">
      ${yearFilterHtml}
      <div id="dobCfDynamic">${dobComplaintsCfDynamicHtml(rows)}</div>
    </div>`;
}

function dobDetailRowHtml(r, dispositionMeaning){
  const disposition = r.disposition_code
    ? `${esc(r.disposition_code)}${dispositionMeaning ? ' — ' + esc(dispositionMeaning) : ''} (${fmtDate(r.disposition_date)})`
    : '—';
  const plainCategory = DOB_COMPLAINT_CATEGORIES[r.complaint_category];
  const rawQueryUrl = `https://data.cityofnewyork.us/resource/eabe-havv.json?complaint_number=${encodeURIComponent(r.complaint_number||'')}`;
  return `<tr class="detail-row"><td colspan="4"><div class="detail-panel">
      <div>${esc(explainDobComplaint(r.complaint_category, plainCategory))}</div>
      <div style="margin-top:8px;"><strong>Complaint #</strong> ${esc(r.complaint_number||'—')} &nbsp; <strong>Unit</strong> ${esc(r.unit||'—')} &nbsp; <strong>BIN</strong> ${esc(r.bin||'—')} &nbsp; <strong>Community board</strong> ${esc(r.community_board||'—')}</div>
      <div style="margin-top:4px;"><strong>Inspected</strong> ${fmtDate(r.inspection_date)} &nbsp; <strong>Disposition</strong> ${disposition}</div>
      <div class="src-links">
        <a href="${rawQueryUrl}" target="_blank" rel="noopener">🔗 View this complaint's raw record (JSON) ↗</a>
        <a href="https://www.nyc.gov/assets/buildings/pdf/complaint_category.pdf" target="_blank" rel="noopener">Full category code legend (PDF) ↗</a>
      </div>
    </div></td></tr>`;
}

function renderThreeOneOne(rows){
  return renderFilterableSection(rows, 'created_date', filteredRows => {
    const types = {};
    filteredRows.forEach(r=>{ const t=r.complaint_type||'Other'; types[t]=(types[t]||0)+1; });
    const top = Object.entries(types).sort((a,b)=>b[1]-a[1]).slice(0,5);
    return {
      emptyMsg:'No 311 service requests found for this address.',
      scope:'threeOneOne', noun:'request',
      stats:[{n:filteredRows.length, label:'Total 311 requests'}, ...top.map(([t,n])=>({n, label:t, attr:'type', value:t}))],
      headers:['Created','Type','Descriptor','Status'],
      // NYC 311's own public tracker resolves a case by "311-{unique_key}" — verified
      // live against portal.311.nyc.gov, so this is a real per-case detail page, not
      // just a link back to the raw dataset.
      linkFn: r => r.unique_key ? `https://portal.311.nyc.gov/sr-details/?srnum=311-${encodeURIComponent(r.unique_key)}` : null,
      rowFn: r => ({
        attrs:{type:r.complaint_type||'Other'},
        cells:[
          `<td>${fmtDate(r.created_date)}</td>`,
          `<td>${esc(r.complaint_type)}</td>`,
          `<td>${esc(r.descriptor||'')}</td>`,
          statusCell(isClosed(r.status), r.status||'—')
        ]
      })
    };
  });
}

function renderEvictions(rows){
  return renderFilterableSection(rows, 'executed_date', filteredRows => ({
    emptyMsg:'No executed evictions found on record for this address (NYC Marshal filings, 2017–present).',
    scope:'evictions', collapsible:false,
    stats:[{n:filteredRows.length, label:'Executed evictions', tone:filteredRows.length>0?'bad':'good'}],
    headers:['Executed','Apt','Type','Docket #'],
    rowFn: r => ({
      attrs:{},
      cells:[
        `<td>${fmtDate(r.executed_date)}</td>`,
        `<td>${esc(r.eviction_apt_num||'—')}</td>`,
        `<td>${esc(r.residential_commercial_ind||'')}</td>`,
        `<td class="muted">${esc(r.docket_number||'—')}</td>`
      ]
    })
  }));
}

function renderRegistrations(rows){
  return renderSection(rows, {
    emptyMsg:'No HPD multiple-dwelling registration found for this address. (Small owner-occupied buildings may not be required to register.)',
    scope:'registrations', collapsible:false,
    headers:['Registration ID','Last registered','Expires'],
    rowFn: r => ({
      attrs:{},
      cells:[
        `<td>${esc(r.registrationid)}</td>`,
        `<td>${fmtDate(r.lastregistrationdate)}</td>`,
        `<td>${fmtDate(r.registrationenddate)}</td>`
      ]
    })
  });
}

function renderRodents(rows){
  return renderFilterableSection(rows, 'inspection_date', filteredRows => {
    const failed = filteredRows.filter(r => (r.result||'').includes('Failed for Rat Activity'));
    return {
      emptyMsg:'No DOHMH rodent inspections found on record for this address.',
      scope:'rodents', noun:'inspection',
      stats:[
        {n:filteredRows.length, label:'Total inspections'},
        {n:failed.length, label:'Failed for rat activity', tone:failed.length>0?'bad':'good', attr:'ratActive', value:'yes'}
      ],
      headers:['Date','Result'],
      rowFn: r => {
        const active = (r.result||'').includes('Failed for Rat Activity');
        return {
          attrs:{ratActive: active ? 'yes' : 'no'},
          cells:[`<td>${fmtDate(r.inspection_date)}</td>`, statusCell(!active, r.result||'—')]
        };
      }
    };
  });
}

// Housing Court cases (HPD Housing Litigations): HPD suing the owner, or tenants suing.
const isOpenCase = r => /pending/i.test(r.casestatus || '');
// "After Trial" / "After Inquest" are findings of harassment; "No Harassment" is not.
const hasHarassmentFinding = r => /^after /i.test((r.findingofharassment || '').trim());
function renderLitigation(rows){
  return renderFilterableSection(rows, 'caseopendate', filteredRows => {
    const open = filteredRows.filter(isOpenCase).length;
    const harassment = filteredRows.filter(hasHarassmentFinding).length;
    return {
      emptyMsg:'No Housing Court cases found on record for this address.',
      scope:'litigation', noun:'court case',
      stats:[
        {n:filteredRows.length, label:'Total cases'},
        {n:open, label:'Open', tone: open ? 'warn' : 'good', attr:'status', value:'open'},
        {n:harassment, label:'Harassment findings', tone: harassment ? 'bad' : 'good', attr:'harassment', value:'yes'}
      ],
      headers:['Opened','Case type','Status','Finding'],
      rowFn: r => ({
        attrs:{status: isOpenCase(r) ? 'open' : 'closed', harassment: hasHarassmentFinding(r) ? 'yes' : 'no'},
        cells:[
          `<td>${fmtDate(r.caseopendate)}</td>`,
          `<td>${esc(r.casetype || '—')}</td>`,
          `<td class="${isOpenCase(r) ? 'status-open' : 'status-closed'}">${esc(r.casestatus || '—')}</td>`,
          `<td>${hasHarassmentFinding(r) ? `<strong>Harassment found</strong> (${esc(r.findingofharassment.toLowerCase())})` : esc(r.findingofharassment || '—')}</td>`
        ]
      })
    };
  });
}

const isActivePermit = (r, now = new Date()) => !!r.expired_date && new Date(r.expired_date) >= now;
function renderDobNowPermits(rows){
  return renderFilterableSection(rows, 'issued_date', filteredRows => {
    const active = filteredRows.filter(r => isActivePermit(r)).length;
    return {
      emptyMsg:'No DOB NOW construction permits found on record for this address.',
      scope:'dobNow', noun:'permit',
      stats:[
        {n:filteredRows.length, label:'Total permits'},
        {n:active, label:'Not yet expired', tone: active ? 'warn' : '', attr:'active', value:'yes'}
      ],
      headers:['Issued','Expires','Work','Status','Description'],
      rowFn: r => ({
        attrs:{active: isActivePermit(r) ? 'yes' : 'no'},
        cells:[
          `<td>${fmtDate(r.issued_date || r.approved_date)}</td>`,
          `<td>${fmtDate(r.expired_date)}</td>`,
          `<td>${esc(r.work_type || '—')}</td>`,
          `<td>${esc(r.permit_status || '—')}</td>`,
          `<td>${esc((r.job_description || '').slice(0, 150))}</td>`
        ]
      })
    };
  });
}

function renderPermits(rows){
  return renderFilterableSection(rows, 'latest_action_date', filteredRows => ({
    emptyMsg:'No older DOB filings found on record for this address.',
    scope:'permits', noun:'permit filing',
    stats:[{n:filteredRows.length, label:'Total filings on record'}],
    headers:['Last updated','Type','Status','Description'],
    rowFn: r => ({
      attrs:{},
      cells:[
        `<td>${esc(r.latest_action_date)}</td>`,
        `<td>${esc(r.job_type)}</td>`,
        `<td>${esc(r.job_status_descrp)}</td>`,
        `<td>${esc((r.job_description||'').slice(0,150))}</td>`
      ]
    })
  }));
}

function renderContacts(rows){
  return renderSection(rows, {
    emptyMsg:'No owner/agent contact on file for the most recent registration.',
    scope:'contacts', collapsible:false,
    headers:['Role','Name','Business address'],
    rowFn: r => {
      const name = r.corporationname || [r.firstname,r.middleinitial,r.lastname].filter(Boolean).join(' ') || '—';
      const addr = [r.businesshousenumber,r.businessstreetname].filter(Boolean).join(' ') +
        (r.businessapartment?(' Apt '+r.businessapartment):'') +
        (r.businesscity?(', '+r.businesscity):'') + (r.businessstate?(', '+r.businessstate):'') + (r.businesszip?(' '+r.businesszip):'');
      return {
        attrs:{},
        cells:[
          `<td>${esc(r.type||r.contactdescription||'—')}${r.title?' ('+esc(r.title)+')':''}</td>`,
          `<td>${esc(name)}</td>`,
          `<td class="muted">${esc(addr.trim()||'—')}</td>`
        ]
      };
    }
  });
}
