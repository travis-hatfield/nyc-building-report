// Explore a Neighborhood: rank buildings by violation history.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Explore a Neighborhood: rank buildings by violation history ----------
function titleCase(s){ return String(s||'').toLowerCase().replace(/\b[a-z]/g, c => c.toUpperCase()); }
function buildingRowHtml(b, tone){
  return `<div class="building-row" role="button" tabindex="0" data-house="${esc(b.houseNumber)}" data-street="${esc(b.street)}" data-boro="${esc(b.boro)}">
      <div>
        <div class="addr">${esc(b.houseNumber)} ${esc(titleCase(b.street))}</div>
        <div class="meta">${b.open} open violation${b.open===1?'':'s'}${b.classC?`, ${b.classC} Class C`:''} · ${b.total} total on record</div>
      </div>
      <span>${tone==='good' ? '👍' : '⚠️'}</span>
    </div>`;
}

const exploreBtn = document.getElementById('exploreBtn');
const exploreResultsEl = document.getElementById('exploreResults');

// A LIKE '%term%' scan of the whole violations table (millions of rows) took 16+
// seconds in testing. Matching against the real, short list of NTA names for the
// chosen borough (~50-60 names) lets every real query use a fast exact/IN match
// instead — 3-4x faster — and doubles as a picker when the user's spelling doesn't
// match NYC Planning's official name. Cached per borough since it barely ever changes.
// Normalize a neighborhood name for tolerant matching: lowercase, DROP apostrophes
// entirely (so "Hell's" == "Hells" == "Hells'"), turn any other punctuation into
// spaces, and collapse whitespace. Apostrophes are removed rather than spaced so the
// three spellings above all collapse to the same token.
function normNbhd(s){
  return String(s || '').toLowerCase()
    .replace(/[’‘']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}
// Common colloquial names that appear in NO official NTA name, mapped to a normalized
// fragment of the official name they belong to. (Many other colloquial names — SoHo,
// Tribeca, DUMBO, Red Hook, Hudson Yards, Turtle Bay… — already match directly because
// NYC's combined NTA names contain them, so they aren't listed here.) Borough-scoped
// search keeps these safe, e.g. "clinton" only resolves to Hell's Kitchen in Manhattan.
const NBHD_ALIASES = {
  'alphabet city': 'east village',
  'nolita': 'little italy',
  'nomad': 'flatiron',
  'clinton': 'hells kitchen',
  'bed stuy': 'bedford stuyvesant',
  'bedstuy': 'bedford stuyvesant',
  'spanish harlem': 'east harlem',
  'el barrio': 'east harlem',
  'lic': 'long island city',
  'fidi': 'financial district'
};
// Return the official NTA names that match a free-text term, tolerant of punctuation
// and common nicknames.
function matchNeighborhoods(ntas, term){
  const q = normNbhd(term);
  if(!q) return [];
  const targets = [q];
  for(const [alias, official] of Object.entries(NBHD_ALIASES)){
    if(q === alias || q.includes(alias) || alias.includes(q)) targets.push(official);
  }
  return ntas.filter(n => {
    const nn = normNbhd(n);
    return targets.some(t => nn.includes(t));
  });
}

const ntaListCache = {};
async function getNtasForBorough(boro){
  if(!ntaListCache[boro]){
    const {rows} = await socrataGet('wvxf-dwi5', new URLSearchParams({
      '$select': 'nta', '$where': `boro='${soql(boro)}'`, '$group': 'nta', '$limit': '200'
    }));
    ntaListCache[boro] = rows.map(r => r.nta).filter(Boolean).sort();
  }
  return ntaListCache[boro];
}

function ntaSuggestionsHtml(ntas){
  return `<div class="top-links">${ntas.map(n => `<a href="#" class="nta-suggestion" data-nta="${esc(n)}">${esc(n)}</a>`).join('')}</div>`;
}

async function runNeighborhoodSearch(){
  const term = document.getElementById('neighborhoodInput').value.trim();
  const boro = document.getElementById('neighborhoodBorough').value;
  if(!term){ formError(document.getElementById('neighborhoodInput'), 'Enter a neighborhood name.'); return; }
  if(!boro){ formError(document.getElementById('neighborhoodBorough'), 'Pick a borough.'); return; }

  exploreBtn.disabled = true;
  exploreBtn.textContent = 'Searching…';
  exploreResultsEl.innerHTML = `<div class="card">${loadingBlock('neighborhood names')}</div>`;

  try{
    const ntas = await getNtasForBorough(boro);
    const matches = matchNeighborhoods(ntas, term);

    if(!matches.length){
      exploreResultsEl.innerHTML = `<div class="card">
          <p class="empty">No neighborhood in ${esc(BORO_NAMES[boro]||boro)} matched “${esc(term)}.” Pick one below (these are NYC Planning's official neighborhood names for this borough):</p>
          ${ntaSuggestionsHtml(ntas)}
        </div>`;
      return;
    }

    exploreResultsEl.innerHTML = `<div class="card">${loadingBlock(`violation records for ${matches.join(', ')}`)}</div>`;

    // Grouped counts computed server-side (not a client-side tally of a capped row
    // fetch) — a busy building can rack up 1000+ historical violation rows, which
    // would silently swallow a page cap long before the neighborhood's other
    // buildings got counted. $group/count(*) aggregates over the *full* matching set
    // regardless of row volume, so counts stay accurate no matter how dense the area.
    const ntaWhere = matches.length === 1
      ? `nta='${soql(matches[0])}'`
      : `nta IN (${matches.map(n => `'${soql(n)}'`).join(',')})`;
    const baseWhere = `boro='${soql(boro)}' AND ${ntaWhere}`;
    // $order biases which buildings survive the 5000-group cap on a very broad match:
    // the "total" list favors low counts (feeds "cleanest"), the other two favor high
    // counts (feed "worst") — so a truncated result still holds the buildings each
    // ranking actually needs, rather than an arbitrary unsorted 5000.
    const groupParams = (extraWhere, countAs, order) => new URLSearchParams({
      '$select': `housenumber,streetname,count(*) as ${countAs}`,
      '$where': extraWhere ? `${baseWhere} AND ${extraWhere}` : baseWhere,
      '$group': 'housenumber,streetname',
      '$order': `${countAs} ${order}`,
      '$limit': '5000'
    });

    const [totalRes, openRes, classCRes] = await Promise.all([
      socrataGet('wvxf-dwi5', groupParams('', 'total', 'ASC')),
      socrataGet('wvxf-dwi5', groupParams(`violationstatus='Open'`, 'open', 'DESC')),
      socrataGet('wvxf-dwi5', groupParams(`violationstatus='Open' AND class='C'`, 'classc', 'DESC'))
    ]);
    const url = totalRes.url;
    const possiblyTruncated = totalRes.rows.length >= 5000 || openRes.rows.length >= 5000;

    const buildings = {};
    const keyOf = r => `${r.housenumber}|${r.streetname}`;
    totalRes.rows.forEach(r => {
      buildings[keyOf(r)] = {houseNumber:r.housenumber, street:r.streetname, boro, total:Number(r.total), open:0, classC:0};
    });
    openRes.rows.forEach(r => { const b = buildings[keyOf(r)]; if(b) b.open = Number(r.open); });
    classCRes.rows.forEach(r => { const b = buildings[keyOf(r)]; if(b) b.classC = Number(r.classc); });
    const list = Object.values(buildings);

    if(!list.length){
      exploreResultsEl.innerHTML = `<div class="card"><p class="empty">${esc(matches.join(', '))} has no HPD violations on record — nothing to rank yet.</p>
          <div class="src-links"><a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a></div></div>`;
      return;
    }

    const cleanest = [...list].sort((a,b) => a.open-b.open || a.classC-b.classC).slice(0,10);
    const worst = [...list].filter(b => b.classC>0 || b.open>0).sort((a,b) => b.classC-a.classC || b.open-a.open).slice(0,10);

    exploreResultsEl.innerHTML = `
        <div class="card full">
          <p class="hint" style="margin-top:0;">${list.length}${possiblyTruncated?'+':''} building${list.length===1?'':'s'} with a violation on record in <strong>${esc(matches.join(', '))}</strong>, ${esc(BORO_NAMES[boro]||boro)}. Click any building to run the full check on it.</p>
          ${possiblyTruncated ? `<p class="hint" style="color:var(--warn);">⚠️ That's a lot of neighborhoods matched at once — this hit the per-search fetch cap, so the rankings below are drawn from a large but not exhaustive sample. Pick one of the specific neighborhoods above (e.g. just "${esc(matches[0])}") for a complete ranking.</p>` : ''}
          ${exploreGlanceHtml(list)}
          <div class="neighborhood-cols">
            <div>
              <h3 style="margin:0 0 8px; font-size:1rem;" title="Ranked among buildings that have at least one violation on record — buildings with zero violations aren't captured by this search at all, see note above.">🏆 Best records (among buildings with violations)</h3>
              ${cleanest.map(b => buildingRowHtml(b,'good')).join('')}
            </div>
            <div>
              <h3 style="margin:0 0 8px; font-size:1rem;">⚠️ Most serious violations</h3>
              ${worst.length ? worst.map(b => buildingRowHtml(b,'bad')).join('') : '<p class="empty">No open Class C violations found among matched buildings.</p>'}
            </div>
          </div>
          <div class="src-links"><a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a></div>
        </div>`;
  }catch(e){
    exploreResultsEl.innerHTML = `<div class="card">${errBlock(e.message)}</div>`;
  }finally{
    exploreBtn.disabled = false;
    exploreBtn.textContent = '🗺️ Search neighborhood';
  }
}
// Neighborhood at a glance: headline tiles plus how open violations spread across
// buildings, so a renter sees whether trouble is everywhere or in a few addresses.
const EXPLORE_BANDS = [
  {label:'None open', test: n => n === 0,           color:'var(--line-green)'},
  {label:'1 to 5',    test: n => n >= 1 && n <= 5,  color:'var(--line-yellow)'},
  {label:'6 to 20',   test: n => n >= 6 && n <= 20, color:'var(--line-orange)'},
  {label:'21+',       test: n => n > 20,            color:'var(--line-red)'}
];
function exploreGlanceHtml(list){
  const total = list.length;
  const openSum = list.reduce((t, b) => t + b.open, 0);
  const cSum = list.reduce((t, b) => t + b.classC, 0);
  const withC = list.filter(b => b.classC > 0).length;
  const bands = EXPLORE_BANDS.map(b => ({...b, n: list.filter(x => b.test(x.open)).length}));
  const pct = n => total ? Math.round(n / total * 100) : 0;
  // Share of all open violations held by the worst 10% of buildings.
  const sorted = list.map(b => b.open).sort((a, b) => b - a);
  const top = sorted.slice(0, Math.max(1, Math.ceil(total / 10))).reduce((t, n) => t + n, 0);
  const concentration = openSum ? Math.round(top / openSum * 100) : 0;
  const fmt = n => n.toLocaleString();
  return `<div class="explore-glance">
      <div class="summary-grid">
        ${statCard(fmt(total), 'Buildings on record')}
        ${statCard(fmt(openSum), 'Open violations', openSum ? 'warn' : 'good')}
        ${statCard(fmt(cSum), 'Open Class C (hazardous)', cSum ? 'bad' : 'good')}
        ${statCard(`${pct(withC)}%`, 'Buildings with open Class C', withC ? 'bad' : 'good')}
      </div>
      <h3 class="tr-h">Open violations per building</h3>
      <div class="tr-split" role="img" aria-label="${bands.map(b => `${b.label}: ${b.n} buildings`).join(', ')}">
        ${bands.filter(b => b.n).map(b => `<span style="width:${b.n / total * 100}%;background:${b.color}" title="${esc(b.label)}: ${b.n}"></span>`).join('')}
      </div>
      <div class="tr-legend">${bands.map(b => `<span><i style="background:${b.color}"></i>${esc(b.label)}: <b>${fmt(b.n)}</b> (${pct(b.n)}%)</span>`).join('')}</div>
      ${openSum ? `<p class="hint explore-concentration">The worst 10% of buildings hold <b>${concentration}%</b> of open violations${concentration >= 50 ? ', so trouble here is concentrated in a few addresses' : ''}.</p>` : ''}
    </div>`;
}

exploreBtn.addEventListener('click', runNeighborhoodSearch);
document.getElementById('neighborhoodInput').addEventListener('keydown', e => { if(e.key==='Enter') runNeighborhoodSearch(); });
// Building rows act as buttons: Enter or Space runs the check, same as a click.
exploreResultsEl.addEventListener('keydown', e => {
  if((e.key === 'Enter' || e.key === ' ') && e.target.matches('.building-row[role="button"]')){
    e.preventDefault();
    e.target.click();
  }
});
exploreResultsEl.addEventListener('click', e => {
  const suggestion = e.target.closest('.nta-suggestion');
  if(suggestion){
    e.preventDefault();
    document.getElementById('neighborhoodInput').value = suggestion.dataset.nta;
    runNeighborhoodSearch();
    return;
  }
  const row = e.target.closest('.building-row');
  if(!row) return;
  switchTab('check');
  document.getElementById('houseNumber').value = row.dataset.house;
  document.getElementById('streetName').value = titleCase(row.dataset.street);
  document.getElementById('borough').value = row.dataset.boro;
  runSearch();
});
