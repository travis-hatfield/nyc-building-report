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

// HPD's official neighborhood names (NTAs), exactly as the violations dataset spells them,
// cut-off names included. Kept here because asking the dataset for them scans millions of
// rows and often timed out. Matching the typed name against this list also lets every
// query use a fast exact match, and gives a picker when the spelling isn't found.
const NTAS_BY_BOROUGH = {
  "BRONX": [
    "Allerton", "Bedford Park", "Belmont", "Castle Hill-Unionport",
    "Claremont Village-Claremont (East)", "Concourse-Concourse Village", "Co-op City", "Crotona Park East",
    "Eastchester-Edenwald-Baychester", "Fordham Heights", "Highbridge", "Hunts Point",
    "Hutchinson Metro Center", "Kingsbridge Heights-Van Cortlandt Village", "Kingsbridge-Marble Hill", "Longwood",
    "Melrose", "Morrisania", "Morris Park", "Mott Haven-Port Morris",
    "Mount Eden-Claremont (West)", "Mount Hope", "Norwood", "Parkchester",
    "Pelham Bay-Country Club-City Island", "Pelham Gardens", "Pelham Parkway-Van Nest", "Riverdale-Spuyten Duyvil",
    "Soundview-Bruckner-Bronx River", "Soundview-Clason Point", "Throgs Neck-Schuylerville", "Tremont",
    "University Heights (North)-Fordham", "University Heights (South)-Morris Heights", "Wakefield-Woodlawn", "Westchester Square",
    "West Farms", "Williamsbridge-Olinville", "Yankee Stadium-Macombs Dam Park"
  ],
  "BROOKLYN": [
    "Bath Beach", "Bay Ridge", "Bedford-Stuyvesant (East)", "Bedford-Stuyvesant (West)",
    "Bensonhurst", "Borough Park", "Brighton Beach", "Brooklyn Heights",
    "Brownsville", "Bushwick (East)", "Bushwick (West)", "Canarsie",
    "Carroll Gardens-Cobble Hill-Gowanus-Red Hook", "Clinton Hill", "Coney Island-Sea Gate", "Crown Heights (North)",
    "Crown Heights (South)", "Cypress Hills", "Downtown Brooklyn-DUMBO-Boerum Hill", "Dyker Heights",
    "East Flatbush-Erasmus", "East Flatbush-Farragut", "East Flatbush-Remsen Village", "East Flatbush-Rugby",
    "East New York-City Line", "East New York-New Lots", "East New York (North)", "East Williamsburg",
    "Flatbush", "Flatbush (West)-Ditmas Park-Parkville", "Flatlands", "Fort Greene",
    "Fort Hamilton", "Gravesend (East)-Homecrest", "Gravesend (South)", "Gravesend (West)",
    "Greenpoint", "Kensington", "Madison", "Mapleton-Midwood (West)",
    "Marine Park-Mill Basin-Bergen Beach", "Midwood", "Ocean Hill", "Park Slope",
    "Prospect Heights", "Prospect Lefferts Gardens-Wingate", "Sheepshead Bay-Manhattan Beach-Gerritsen Beach", "South Williamsburg",
    "Spring Creek-Starrett City", "Sunset Park (Central)", "Sunset Park (East)-Borough Park (West)", "Sunset Park (West)",
    "Williamsburg", "Windsor Terrace-South Slope"
  ],
  "MANHATTAN": [
    "Chelsea-Hudson Yards", "Chinatown-Two Bridges", "East Harlem (North)", "East Harlem (South)",
    "East Midtown-Turtle Bay", "East Village", "Financial District-Battery Park City", "Gramercy",
    "Greenwich Village", "Hamilton Heights-Sugar Hill", "Harlem (North)", "Harlem (South)",
    "Hell's Kitchen", "Inwood", "Kingsbridge-Marble Hill", "Lower East Side",
    "Manhattanville-West Harlem", "Midtown South-Flatiron-Union Square", "Midtown-Times Square", "Morningside Heights",
    "Morrisania", "Murray Hill-Kips Bay", "Randall's Island", "SoHo-Little Italy-Hudson Square",
    "Stuyvesant Town-Peter Cooper Village", "Tribeca-Civic Center", "Upper East Side-Carnegie Hill", "Upper East Side-Lenox Hill-Roosevelt Island",
    "Upper East Side-Yorkville", "Upper West Side (Central)", "Upper West Side-Lincoln Square", "Upper West Side-Manhattan Valley",
    "Washington Heights (North)", "Washington Heights (South)", "West Village"
  ],
  "QUEENS": [
    "Astoria (Central)", "Astoria (East)-Woodside (North)", "Astoria (North)-Ditmars-Steinway", "Auburndale",
    "Baisley Park", "Bayside", "Bay Terrace-Clearview", "Bellerose",
    "Breezy Point-Belle Harbor-Rockaway Park-Broad Chan", "Cambria Heights", "College Point", "Corona",
    "Douglaston-Little Neck", "East Elmhurst", "East Flushing", "Elmhurst",
    "Far Rockaway-Bayswater", "Flushing Meadows-Corona Park", "Flushing-Willets Point", "Forest Hills",
    "Fresh Meadows-Utopia", "Glendale", "Glen Oaks-Floral Park-New Hyde Park", "Hollis",
    "Howard Beach-Lindenwood", "Jackson Heights", "Jamaica", "Jamaica Estates-Holliswood",
    "Jamaica Hills-Briarwood", "Kew Gardens", "Kew Gardens Hills", "Laurelton",
    "Long Island City-Hunters Point", "Maspeth", "Middle Village", "Murray Hill-Broadway Flushing",
    "North Corona", "Oakland Gardens-Hollis Hills", "Old Astoria-Hallets Point", "Ozone Park",
    "Ozone Park (North)", "Pomonok-Electchester-Hillcrest", "Queensboro Hill", "Queensbridge-Ravenswood-Dutch Kills",
    "Queens Village", "Rego Park", "Richmond Hill", "Ridgewood",
    "Rockaway Beach-Arverne-Edgemere", "Rosedale", "South Jamaica", "South Ozone Park",
    "South Richmond Hill", "Springfield Gardens (North)-Rochdale Village", "Springfield Gardens (South)-Brookville", "St. Albans",
    "Sunnyside", "Sunnyside Yards (North)", "Whitestone-Beechhurst", "Woodhaven",
    "Woodside"
  ],
  "STATEN ISLAND": [
    "Annadale-Huguenot-Prince's Bay-Woodrow", "Arden Heights-Rossville", "Freshkills Park (South)", "Grasmere-Arrochar-South Beach-Dongan Hills",
    "Great Kills-Eltingville", "Mariner's Harbor-Arlington-Graniteville", "New Dorp-Midland Beach", "New Springville-Willowbrook-Bulls Head-Travis",
    "Oakwood-Richmondtown", "Port Richmond", "Rosebank-Shore Acres-Park Hill", "St. George-New Brighton",
    "Todt Hill-Emerson Hill-Lighthouse Hill-Manor Heigh", "Tompkinsville-Stapleton-Clifton-Fox Hills", "Tottenville-Charleston", "Westerleigh-Castleton Corners",
    "West New Brighton-Silver Lake-Grymes Hill"
  ]
};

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

function ntaSuggestionsHtml(ntas){
  return `<div class="top-links">${ntas.map(n => `<a href="#" class="nta-suggestion" data-nta="${esc(n)}">${esc(n)}</a>`).join('')}</div>`;
}

// These count every violation in a neighborhood, so they get longer than a report section.
const EXPLORE_TIMEOUT_MS = 30000;

async function runNeighborhoodSearch(){
  const term = document.getElementById('neighborhoodInput').value.trim();
  const boro = document.getElementById('neighborhoodBorough').value;
  if(!term){ formError(document.getElementById('neighborhoodInput'), 'Enter a neighborhood name.'); return; }
  if(!boro){ formError(document.getElementById('neighborhoodBorough'), 'Pick a borough.'); return; }

  exploreBtn.disabled = true;
  exploreBtn.textContent = 'Searching…';
  exploreResultsEl.innerHTML = `<div class="card">${loadingBlock('violation records')}</div>`;

  try{
    const ntas = NTAS_BY_BOROUGH[boro] || [];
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
      '$select': `housenumber,streetname,max(bbl) as bbl,count(*) as ${countAs}`,
      '$where': extraWhere ? `${baseWhere} AND ${extraWhere}` : baseWhere,
      '$group': 'housenumber,streetname',
      '$order': `${countAs} ${order}`,
      '$limit': '5000'
    });

    const [totalRes, openRes, classCRes] = await Promise.all([
      socrataGet('wvxf-dwi5', groupParams('', 'total', 'ASC'), EXPLORE_TIMEOUT_MS),
      socrataGet('wvxf-dwi5', groupParams(`violationstatus='Open'`, 'open', 'DESC'), EXPLORE_TIMEOUT_MS),
      socrataGet('wvxf-dwi5', groupParams(`violationstatus='Open' AND class='C'`, 'classc', 'DESC'), EXPLORE_TIMEOUT_MS)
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
              <h3 style="margin:0 0 8px; font-size:1rem;">🏆 Best records (among buildings with violations)</h3>
              ${cleanest.map(b => buildingRowHtml(b,'good')).join('')}
            </div>
            <div>
              <h3 style="margin:0 0 8px; font-size:1rem;">⚠️ Most serious violations</h3>
              ${worst.length ? worst.map(b => buildingRowHtml(b,'bad')).join('') : '<p class="empty">No open Class C violations found among matched buildings.</p>'}
            </div>
          </div>
          <div class="src-links"><a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a></div>
        </div>
        <div class="card full" id="exploreSpotless"></div>`;
    showSpotless(matches, boro, totalRes.rows, totalRes.rows.length >= 5000);
  }catch(e){
    exploreResultsEl.innerHTML = `<div class="card"><p class="err">⚠ The violation records didn't load (${esc(e.message)}). Try the search again.</p></div>`;
  }finally{
    exploreBtn.disabled = false;
    exploreBtn.textContent = '🗺️ Search neighborhood';
  }
}
// ---------- Nothing on record: city property data minus buildings with a violation ----------
const SPOTLESS_PAGE = 10;
const SPOTLESS_MIN_UNITS = 3; // below this HPD rarely inspects, so a blank record says little
const MAX_LOTS = 20000;

// Compares PLUTO lots with the violation rows. A lot counts as spotless only when neither
// its tax lot (BBL) nor its address appears there; condos can be filed under another lot.
function spotlessLots(lots, violationRows){
  const addressKey = (house, street) => `${String(house).toUpperCase()}|${streetTokens(street).join(' ')}`;
  const bbls = new Set(violationRows.map(r => r.bbl && String(Math.round(Number(r.bbl)))));
  const addresses = new Set(violationRows.map(r => addressKey(r.housenumber, r.streetname)));
  return lots.map(r => {
    const m = /^(\d[\w-]*)\s+(.+)$/.exec((r.address || '').trim());
    return m && {bbl: String(Math.round(Number(r.bbl))), houseNumber: m[1], street: m[2],
      units: Number(r.unitsres) || 0, yearBuilt: Number(r.yearbuilt) || null};
  }).filter(b => b && !bbls.has(b.bbl) && !addresses.has(addressKey(b.houseNumber, b.street)))
    .sort((a, b) => b.units - a.units);
}

let _spotlessRun = 0;
async function showSpotless(ntas, boro, violationRows, truncated){
  const run = ++_spotlessRun;
  const el = document.getElementById('exploreSpotless');
  const head = '<h3 style="margin:0 0 8px; font-size:1rem;">✨ No violations on record</h3>';
  if(truncated){
    el.innerHTML = `${head}<p class="hint">Too many buildings matched to work this out. Pick one neighborhood from the list to see it.</p>`;
    return;
  }
  el.innerHTML = head + loadingBlock('city property records');
  try{
    const boroTracts = await socrataGet('hm78-6dwm', new URLSearchParams({
      '$select': 'boroct2020,ntaname', '$where': `boroname='${soql(BORO_NAMES[boro])}'`, '$limit': '1000'}), EXPLORE_TIMEOUT_MS);
    // The violation data cuts names at 50 characters; this list has them in full.
    const tracts = boroTracts.rows.filter(r => ntas.includes(String(r.ntaname).slice(0, 50)));
    if(!tracts.length) throw new Error('no census tracts matched');
    const lots = await socrataGet('64uk-42ks', new URLSearchParams({
      '$select': 'bbl,address,unitsres,yearbuilt',
      '$where': `unitsres>=${SPOTLESS_MIN_UNITS} AND bct2020 in(${tracts.map(r => `'${soql(r.boroct2020)}'`).join(',')})`,
      '$limit': String(MAX_LOTS)}), EXPLORE_TIMEOUT_MS);
    if(run !== _spotlessRun) return; // a newer search replaced this one
    const list = spotlessLots(lots.rows, violationRows);
    let shown = SPOTLESS_PAGE;
    const draw = () => {
      el.innerHTML = `${head}
        <p class="hint" style="margin-top:0;"><b>${list.length.toLocaleString()}</b> of ${lots.rows.length.toLocaleString()} buildings with ${SPOTLESS_MIN_UNITS} or more apartments never appear in HPD's violation data. Largest first. New buildings have had less time to collect any, so check the year.</p>
        ${list.slice(0, shown).map(b => `<div class="building-row" role="button" tabindex="0" data-house="${esc(b.houseNumber)}" data-street="${esc(b.street)}" data-boro="${esc(boro)}">
          <div><div class="addr">${esc(b.houseNumber)} ${esc(titleCase(b.street))}</div>
          <div class="meta">${b.units.toLocaleString()} apartments${b.yearBuilt ? ` · built ${b.yearBuilt}` : ''}</div></div><span>✨</span></div>`).join('')}
        ${list.length > shown ? `<div class="actions"><button type="button" class="secondary spotless-more">Show ${Math.min(SPOTLESS_PAGE * 2, list.length - shown)} more</button></div>` : ''}
        <div class="src-links"><a href="${lots.url}" target="_blank" rel="noopener">View property records (JSON) ↗</a></div>`;
      el.querySelector('.spotless-more')?.addEventListener('click', () => { shown += SPOTLESS_PAGE * 2; draw(); });
    };
    draw();
  }catch(e){
    if(run === _spotlessRun) el.innerHTML = `${head}<p class="err">⚠ The city property records didn't load (${esc(e.message)}), so buildings with no violations aren't listed. Search again to retry.</p>`;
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
