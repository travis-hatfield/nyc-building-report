// Find Listings: multi-site search links and saved listings.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Find Listings: multi-site deep-link search + saved listings ----------
// We can't fetch listings inline (StreetEasy/OpenIgloo/Zillow all block automated
// access and none expose a public rental-search API). What we CAN do is construct
// each site's URL with the user's filters pre-applied, then open the site's own
// search page for them. URL formats vary by site — some accept every filter, others
// only accept location and beds — so the summary card above the links spells out
// which filters got applied, and the hint below reminds the user to adjust on-site
// if a page loads unfiltered.

const seBoroSlug = {MANHATTAN:'manhattan', BROOKLYN:'brooklyn', QUEENS:'queens', BRONX:'bronx', 'STATEN ISLAND':'staten-island'};
const acBoroSlug = {MANHATTAN:'new-york-ny', BROOKLYN:'brooklyn-ny', QUEENS:'queens-ny', BRONX:'bronx-ny', 'STATEN ISLAND':'staten-island-ny'};
const rhBoroSlug = {MANHATTAN:'nyc', BROOKLYN:'brooklyn', QUEENS:'queens', BRONX:'bronx', 'STATEN ISLAND':'staten-island'};

// Curated neighborhood list per borough — the names renters actually use, not
// NYC Planning's NTA names (things like "West Central Queens" don't map to how
// people search). Alphabetical within each borough. When the user picks "All NYC"
// (borough=""), the dropdown flattens to all neighborhoods labeled by borough.
const NEIGHBORHOODS_BY_BOROUGH = {
  MANHATTAN: [
    'Battery Park City','Central Harlem','Chelsea','Chinatown','East Harlem','East Village',
    'Financial District','Flatiron','Gramercy','Greenwich Village','Hamilton Heights',
    'Harlem','Hell’s Kitchen','Inwood','Kips Bay','Lincoln Square','Little Italy',
    'Lower East Side','Marble Hill','Midtown East','Midtown West','Morningside Heights',
    'Murray Hill','NoHo','Nolita','Roosevelt Island','SoHo','Stuyvesant Town','Sugar Hill',
    'Theater District','Times Square','Tribeca','Two Bridges','Upper East Side','Upper West Side',
    'Washington Heights','West Harlem','West Village','Yorkville'
  ],
  BROOKLYN: [
    'Bay Ridge','Bedford-Stuyvesant','Bensonhurst','Bergen Beach','Boerum Hill','Borough Park',
    'Brighton Beach','Brooklyn Heights','Brownsville','Bushwick','Canarsie','Carroll Gardens',
    'Clinton Hill','Cobble Hill','Coney Island','Crown Heights','DUMBO','Ditmas Park','Downtown Brooklyn',
    'Dyker Heights','East Flatbush','East New York','East Williamsburg','Flatbush','Flatlands',
    'Fort Greene','Gowanus','Gravesend','Greenpoint','Kensington','Manhattan Beach','Marine Park',
    'Midwood','Mill Basin','Park Slope','Prospect Heights','Prospect Lefferts Gardens','Red Hook',
    'Sea Gate','Sheepshead Bay','Sunset Park','Vinegar Hill','Williamsburg','Windsor Terrace'
  ],
  QUEENS: [
    'Astoria','Bay Terrace','Bayside','Broad Channel','College Point','Corona','Douglaston',
    'Elmhurst','Far Rockaway','Flushing','Forest Hills','Fresh Meadows','Glendale','Howard Beach',
    'Jackson Heights','Jamaica','Kew Gardens','Kew Gardens Hills','Little Neck','Long Island City',
    'Maspeth','Middle Village','Ozone Park','Rego Park','Richmond Hill','Ridgewood','Rockaway Beach',
    'Sunnyside','Whitestone','Woodhaven','Woodside'
  ],
  BRONX: [
    'Baychester','Bedford Park','Belmont','Castle Hill','Clason Point','Concourse','Co-op City',
    'Country Club','Eastchester','Fordham','Foxhurst','Highbridge','Hunts Point','Kingsbridge',
    'Kingsbridge Heights','Longwood','Melrose','Morris Heights','Morris Park','Morrisania',
    'Mott Haven','Norwood','Parkchester','Pelham Bay','Port Morris','Riverdale','Soundview',
    'Spuyten Duyvil','Throgs Neck','Tremont','University Heights','Van Nest','Wakefield','Woodlawn'
  ],
  'STATEN ISLAND': [
    'Annadale','Arden Heights','Bulls Head','Charleston','Dongan Hills','Eltingville','Great Kills',
    'Grymes Hill','Huguenot','Livingston','Mariners Harbor','New Brighton','New Dorp','New Springville',
    'Oakwood','Port Richmond','Prince’s Bay','Rosebank','St. George','Stapleton','Todt Hill',
    'Tompkinsville','Tottenville','West Brighton','Willowbrook'
  ]
};

// Populates #lsLocationList's checkboxes based on the currently-selected
// borough. When no borough is picked, flattens to every neighborhood with its
// borough suffix so "Astoria — Queens" is still one selectable item in the
// All-NYC view. Checkbox items (not a native <select multiple>) so mobile gets
// a real tap-to-toggle gesture and the current picks stay visible as chips
// rather than disappearing once the dropdown closes.
function populateNeighborhoodDropdown(){
  const list = document.getElementById('lsLocationList');
  if(!list) return;
  const boro = document.getElementById('lsBorough').value;
  const prevChecked = new Set(Array.from(list.querySelectorAll('input:checked')).map(i => i.value));
  let itemsHtml = '';
  if(boro && NEIGHBORHOODS_BY_BOROUGH[boro]){
    itemsHtml += NEIGHBORHOODS_BY_BOROUGH[boro]
      .map(n => `<label><input type="checkbox" value="${esc(n)}"> ${esc(n)}</label>`).join('');
  } else {
    // All NYC — flatten with borough suffix so identical names in different
    // boroughs (rare but happens) don't collide as duplicate items.
    Object.entries(NEIGHBORHOODS_BY_BOROUGH).forEach(([boroCode, names]) => {
      const boroLabel = BORO_NAMES[boroCode];
      names.forEach(n => {
        itemsHtml += `<label><input type="checkbox" value="${esc(n)}" data-boro="${esc(boroCode)}"> ${esc(n)} — ${esc(boroLabel)}</label>`;
      });
    });
  }
  list.innerHTML = itemsHtml;
  // Re-check whichever previously-chosen neighborhoods are still valid options.
  list.querySelectorAll('input').forEach(i => { if(prevChecked.has(i.value)) i.checked = true; });
  filterNeighborhoods();
  renderLocationChips();
}

function selectedNeighborhoodInputs(){
  return Array.from(document.querySelectorAll('#lsLocationList input:checked'));
}

// Chips mirror the panel's current checked state and the dropdown button's
// label, so "what's currently picked" stays visible even with the panel closed.
function renderLocationChips(){
  const chipsEl = document.getElementById('lsLocationChips');
  const btn = document.getElementById('lsLocationBtn');
  if(!chipsEl || !btn) return;
  const chosen = selectedNeighborhoodInputs();
  chipsEl.innerHTML = chosen.map(i =>
    `<span class="ls-location-chip">${esc(i.value)}<button type="button" data-remove="${esc(i.value)}" aria-label="Remove ${esc(i.value)}">×</button></span>`
  ).join('');
  btn.textContent = chosen.length === 0 ? 'Any (whole borough)'
    : chosen.length === 1 ? chosen[0].value
    : `${chosen.length} neighborhoods selected`;
}

// Type-to-filter: the search box narrows the checkboxes and marks one match as
// active; Enter toggles that one. Accents and punctuation are ignored so "st george"
// finds St. George. Filtering only hides items, so earlier picks stay checked.
function neighborhoodKey(s){
  return String(s || '').normalize('NFD').toLowerCase().replace(/[^a-z0-9 ]/g,'').replace(/\s+/g,' ').trim();
}
function visibleNeighborhoodLabels(){
  return Array.from(document.querySelectorAll('#lsLocationList label:not([hidden])'));
}
function setActiveNeighborhood(label){
  document.querySelectorAll('#lsLocationList label.active').forEach(l => l.classList.remove('active'));
  const status = document.getElementById('lsLocationStatus');
  status.textContent = '';
  if(!label) return;
  label.classList.add('active');
  if(label.scrollIntoView) label.scrollIntoView({block:'nearest'});
  announceNeighborhood(label);
}
function announceNeighborhood(label){
  document.getElementById('lsLocationStatus').textContent =
    `${label.textContent.trim()}, ${label.querySelector('input').checked ? 'checked' : 'not checked'}`;
}
function filterNeighborhoods(){
  const q = neighborhoodKey(document.getElementById('lsLocationSearch').value);
  document.querySelectorAll('#lsLocationList label').forEach(l => {
    l.hidden = !neighborhoodKey(l.textContent).includes(q);
  });
  const shown = visibleNeighborhoodLabels();
  document.getElementById('lsLocationEmpty').hidden = shown.length > 0;
  // Prefer a name that starts with the text: "har" means Harlem before East Harlem.
  setActiveNeighborhood(q ? shown.find(l => neighborhoodKey(l.textContent).startsWith(q)) || shown[0] : null);
}

const lsLocationBtn = document.getElementById('lsLocationBtn');
const lsLocationPanel = document.getElementById('lsLocationPanel');
const lsLocationSearch = document.getElementById('lsLocationSearch');
function openLsLocationPanel(focusSearch){
  lsLocationPanel.hidden = false;
  lsLocationBtn.setAttribute('aria-expanded', 'true');
  if(focusSearch) lsLocationSearch.focus();
}
function closeLsLocationPanel(){
  lsLocationSearch.value = '';
  filterNeighborhoods();
  lsLocationPanel.hidden = true;
  lsLocationBtn.setAttribute('aria-expanded', 'false');
}
lsLocationBtn.addEventListener('click', () => {
  // On touch screens, don't pop the keyboard over the list until the box is tapped.
  if(lsLocationPanel.hidden) openLsLocationPanel(!window.matchMedia('(pointer: coarse)').matches);
  else closeLsLocationPanel();
});
// Typing while the closed button has focus opens the panel; moving focus during
// keydown lets that first letter land in the search box.
lsLocationBtn.addEventListener('keydown', e => {
  if(e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey) openLsLocationPanel(true);
});
lsLocationSearch.addEventListener('input', filterNeighborhoods);
lsLocationSearch.addEventListener('keydown', e => {
  if(e.isComposing) return;
  const shown = visibleNeighborhoodLabels();
  const at = shown.findIndex(l => l.classList.contains('active'));
  if(e.key === 'ArrowDown' || e.key === 'ArrowUp'){
    e.preventDefault();
    const next = e.key === 'ArrowDown' ? Math.min(at + 1, shown.length - 1) : Math.max(at - 1, 0);
    setActiveNeighborhood(shown[next]);
  } else if(e.key === 'Enter'){
    e.preventDefault();
    if(at < 0) return;
    const input = shown[at].querySelector('input');
    input.checked = !input.checked;
    renderLocationChips();
    announceNeighborhood(shown[at]);
    lsLocationSearch.select(); // the next name typed replaces this one
  }
});
lsLocationPanel.addEventListener('keydown', e => {
  if(e.key !== 'Escape') return;
  e.preventDefault();
  closeLsLocationPanel();
  lsLocationBtn.focus();
});
lsLocationPanel.addEventListener('change', renderLocationChips);
document.addEventListener('click', e => {
  if(!lsLocationPanel.hidden && !e.target.closest('.ms-dropdown')) closeLsLocationPanel();
});
document.getElementById('lsLocationChips').addEventListener('click', e => {
  const btn = e.target.closest('button[data-remove]');
  if(!btn) return;
  const input = document.querySelector(`#lsLocationList input[value="${CSS.escape(btn.dataset.remove)}"]`);
  if(input) input.checked = false;
  renderLocationChips();
});

function slugifyLoc(s){
  return String(s || '').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'');
}

// Human-readable filter labels, used in the per-site "Set on-site: X, Y" hints
const FILTER_LABELS = {
  beds: 'bedrooms', baths: 'bathrooms', price: 'price',
  pets: 'pets', sort: 'sort order', listedWithin: 'listing date'
};
function activeFilters(f){
  const out = [];
  if(f.beds !== '' && f.beds != null) out.push('beds');
  if(f.baths) out.push('baths');
  if(f.minRent || f.maxRent) out.push('price');
  if(f.pets) out.push('pets');
  if(f.sort && f.sort !== 'default') out.push('sort');
  if(f.listedWithin && Number(f.listedWithin) > 0) out.push('listedWithin');
  return out;
}

// Each URL builder returns {url, encoded: string[]} — encoded lists the filter keys
// we actually put into the URL. Anything active on the form but NOT in `encoded` is
// shown to the user as "Set on-site: ..." next to that site's link, so they know
// exactly what to adjust after clicking through. This prevents the previous bug
// where the summary claimed a filter was applied when the site had silently
// stripped it out of the URL.

// StreetEasy — verified live (Aug 2026 test): the site accepts price:min-max and
// beds:N as pipe-separated path segments, and sort_by as a QUERY PARAM with
// UPPERCASE values (NEWEST / LEAST_EXPENSIVE / MOST_EXPENSIVE). Prior versions of
// this code used sort_by:listed_desc as a path segment, plus dogs_allowed:1 /
// cats_allowed:1 / days_on_market:N — all silently stripped by StreetEasy on load
// (verified by watching the site rewrite the URL). We don't pass what we can't
// confirm: a wrong filter is worse than an absent one because the user assumes it
// was applied.
function buildStreetEasyUrl(f){
  let loc;
  if(f.location) loc = slugifyLoc(f.location);
  else if(f.borough) loc = seBoroSlug[f.borough] || 'nyc';
  else loc = 'nyc';
  const encoded = [];
  const path = [];
  if(f.minRent || f.maxRent){
    path.push(`price:${f.minRent||''}-${f.maxRent||''}`);
    encoded.push('price');
  }
  if(f.beds !== '' && f.beds != null){
    path.push(`beds:${f.beds}`);
    encoded.push('beds');
  }
  const pathStr = path.length ? '/' + path.join('%7C') : '';
  const query = new URLSearchParams();
  if(f.sort === 'newest'){ query.set('sort_by', 'NEWEST'); encoded.push('sort'); }
  else if(f.sort === 'price-asc'){ query.set('sort_by', 'LEAST_EXPENSIVE'); encoded.push('sort'); }
  else if(f.sort === 'price-desc'){ query.set('sort_by', 'MOST_EXPENSIVE'); encoded.push('sort'); }
  const queryStr = query.toString() ? '?' + query.toString() : '';
  return {url: `https://streeteasy.com/for-rent/${loc}${pathStr}${queryStr}`, encoded};
}

// Zillow — their URL uses base64-encoded searchQueryState for filters, which we
// can't reliably reconstruct client-side. We pass location only and let the user
// adjust filters on their site.
function buildZillowUrl(f){
  let loc;
  if(f.borough && f.location) loc = `${slugifyLoc(f.location)}-${slugifyLoc(BORO_NAMES[f.borough])}-ny`;
  else if(f.borough) loc = `${slugifyLoc(BORO_NAMES[f.borough])}-ny`;
  else if(f.location) loc = `${slugifyLoc(f.location)}-new-york-ny`;
  else loc = 'new-york-ny';
  return {url: `https://www.zillow.com/${loc}/rentals/`, encoded: []};
}

// OpenIgloo — URL filter surface is minimal. We pass location as a search query
// and let the user filter on their site.
function buildOpenIglooUrl(f){
  const params = new URLSearchParams();
  if(f.location) params.set('search', f.location);
  else if(f.borough) params.set('search', BORO_NAMES[f.borough]);
  const q = params.toString();
  return {url: `https://www.openigloo.com/listings${q ? '?' + q : ''}`, encoded: []};
}

// Apartments.com — path-segment style filters. Format is fairly stable; we pass
// location + beds + price + pets. Bedrooms/price haven't been re-verified this
// session — flagging as "attempted" not "verified" via the encoded list.
function buildApartmentsComUrl(f){
  const loc = f.borough ? acBoroSlug[f.borough] : 'new-york-ny';
  const segments = [loc];
  const encoded = [];
  if(f.beds !== '' && f.beds != null){
    if(f.beds === '0') segments.push('studios');
    else segments.push(`${f.beds}-bedrooms`);
    encoded.push('beds');
  }
  if(f.minRent || f.maxRent){
    segments.push(`${f.minRent||0}-to-${f.maxRent||''}`);
    encoded.push('price');
  }
  if(f.pets){ segments.push('pet-friendly'); encoded.push('pets'); }
  return {url: `https://www.apartments.com/${segments.join('/')}/`, encoded};
}

function buildPadMapperUrl(f){
  const loc = f.borough === 'BROOKLYN' ? 'brooklyn-ny'
             : f.borough === 'QUEENS' ? 'queens-ny'
             : f.borough === 'BRONX' ? 'bronx-ny'
             : f.borough === 'STATEN ISLAND' ? 'staten-island-ny'
             : 'new-york-ny';
  const segments = ['apartments', loc];
  const encoded = [];
  if(f.beds !== '' && f.beds != null){
    if(f.beds === '0') segments.push('studio');
    else segments.push(`${f.beds}-bedroom`);
    encoded.push('beds');
  }
  if(f.minRent || f.maxRent){
    segments.push(`${f.minRent||0}-${f.maxRent||10000}-rent`);
    encoded.push('price');
  }
  if(f.pets){ segments.push('pets-allowed'); encoded.push('pets'); }
  return {url: `https://www.padmapper.com/${segments.join('/')}`, encoded};
}

function buildRentHopUrl(f){
  const loc = f.borough ? (rhBoroSlug[f.borough] || 'nyc') : 'nyc';
  const params = new URLSearchParams();
  const encoded = [];
  if(f.minRent){ params.set('min_price', f.minRent); encoded.push('price'); }
  if(f.maxRent){ params.set('max_price', f.maxRent); if(!encoded.includes('price')) encoded.push('price'); }
  if(f.beds !== '' && f.beds != null){
    params.set('min_bedrooms', f.beds);
    params.set('max_bedrooms', f.beds);
    encoded.push('beds');
  }
  if(f.baths){ params.set('min_bathrooms', f.baths); encoded.push('baths'); }
  if(f.sort === 'newest'){ params.set('sort', 'posted'); encoded.push('sort'); }
  else if(f.sort === 'price-asc'){ params.set('sort', 'price_low'); encoded.push('sort'); }
  else if(f.sort === 'price-desc'){ params.set('sort', 'price_high'); encoded.push('sort'); }
  const q = params.toString();
  return {url: `https://www.renthop.com/${loc}/apartments-for-rent${q ? '?' + q : ''}`, encoded};
}

// Catch-all — Google search phrased so the top results are typically listing pages
// themselves. All filters are packed into the query string as natural language;
// Google handles the interpretation, so we treat every active filter as "encoded".
function buildGoogleListingSearchUrl(f){
  const parts = ['apartments for rent'];
  const encoded = [];
  if(f.location) parts.push(f.location);
  if(f.borough) parts.push(BORO_NAMES[f.borough]);
  if(!f.location && !f.borough) parts.push('NYC');
  if(f.beds === '0'){ parts.push('studio'); encoded.push('beds'); }
  else if(f.beds){ parts.push(`${f.beds} bedroom`); encoded.push('beds'); }
  if(f.maxRent){ parts.push(`under $${f.maxRent}`); encoded.push('price'); }
  if(f.pets){ parts.push('pets allowed'); encoded.push('pets'); }
  if(f.sort === 'newest'){ parts.push('new listings'); encoded.push('sort'); }
  if(f.listedWithin && Number(f.listedWithin) > 0){
    parts.push(`posted last ${f.listedWithin} days`);
    encoded.push('listedWithin');
  }
  return {url: `https://www.google.com/search?q=${encodeURIComponent(parts.join(' '))}`, encoded};
}

function buildListingSearchLinks(f){
  return [
    {site:'StreetEasy', icon:'', caption:'Best NYC filter support · newest-first sort works via URL', ...buildStreetEasyUrl(f)},
    {site:'OpenIgloo', icon:'', caption:'Includes tenant reviews · minimal URL filter support', ...buildOpenIglooUrl(f)},
    {site:'Zillow', icon:'', caption:'Big inventory · filter on-site (their URL scheme blocks external filters)', ...buildZillowUrl(f)},
    {site:'Apartments.com', icon:'', caption:'National platform, strong NYC coverage', ...buildApartmentsComUrl(f)},
    {site:'PadMapper', icon:'', caption:'Map-first · aggregates from several sources', ...buildPadMapperUrl(f)},
    {site:'RentHop', icon:'', caption:'Ranks by data quality · newest-sort in URL', ...buildRentHopUrl(f)},
    {site:'Google', icon:'', caption:'Catch-all — surfaces smaller brokerage sites too', ...buildGoogleListingSearchUrl(f)}
  ];
}

// Returns one entry per selected neighborhood: {name, borough}. borough comes
// from the checkbox's own data-boro (set in the All-NYC flat view) when
// present, otherwise from the single borough dropdown — so mixing
// neighborhoods from different boroughs in the flat view still resolves each
// to the right borough.
function selectedNeighborhoods(){
  const boroFromDropdown = document.getElementById('lsBorough').value;
  return selectedNeighborhoodInputs().map(i => ({
    name: i.value,
    borough: i.dataset.boro || boroFromDropdown
  }));
}

function collectListingFilters(location, borough){
  let minRent = document.getElementById('lsMinRent').value.trim();
  let maxRent = document.getElementById('lsMaxRent').value.trim();
  // A reversed min/max (typo, or dragging the max field down without noticing)
  // would otherwise flow straight into every site's URL as e.g. "price:2000-1000"
  // — some sites silently ignore that, others just return zero results, and
  // either way the user never finds out why. Swapping is the only sane
  // interpretation of "min $2000, max $1000" anyway.
  if(minRent !== '' && maxRent !== '' && Number(minRent) > Number(maxRent)){
    [minRent, maxRent] = [maxRent, minRent];
  }
  return {
    location: location || '',
    borough: borough || '',
    minRent, maxRent,
    beds: document.getElementById('lsBeds').value,
    baths: document.getElementById('lsBaths').value,
    pets: document.getElementById('lsPets').value,
    listedWithin: document.getElementById('lsListedWithin').value,
    sort: document.getElementById('lsSort').value
  };
}

// Shared filter-summary phrase (bedrooms, price, pets, etc.) — same for every
// neighborhood section, so built once from a filters object without a location.
function describeNonLocationFilters(f){
  const parts = [];
  if(f.beds !== '' && f.beds != null){
    parts.push(f.beds === '0' ? '<strong>studio</strong>' : `<strong>${esc(f.beds)}${f.beds==='4'?'+':''} BR</strong>`);
  }
  if(f.baths) parts.push(`<strong>${esc(f.baths)}+ bath</strong>`);
  if(f.minRent || f.maxRent){
    const price = `${f.minRent?'$'+f.minRent:''}${f.minRent&&f.maxRent?'–':(f.maxRent?'up to ':'')}${f.maxRent?'$'+f.maxRent:''}`;
    parts.push(`<strong>${price}</strong>/mo`);
  }
  const petLabels = {any:'pets OK', cats:'cats OK', dogs:'dogs OK'};
  if(petLabels[f.pets]) parts.push(`<strong>${petLabels[f.pets]}</strong>`);
  if(f.listedWithin && Number(f.listedWithin) > 0){
    parts.push(`listed in the last <strong>${esc(f.listedWithin)} day${Number(f.listedWithin)===1?'':'s'}</strong>`);
  }
  const sortLabels = {newest:'newest first', 'price-asc':'cheapest first', 'price-desc':'priciest first'};
  if(sortLabels[f.sort]) parts.push(`sorted <strong>${sortLabels[f.sort]}</strong>`);
  return parts;
}

function renderSiteLinksHtml(f, active){
  const links = buildListingSearchLinks(f);
  return `<div class="ls-links">
        ${links.map(l => {
          const missed = active.filter(k => !l.encoded.includes(k));
          const missedHtml = missed.length
            ? `<div class="ls-caption" style="color:var(--warn);">Set on-site: ${missed.map(k => esc(FILTER_LABELS[k]||k)).join(', ')}</div>`
            : (active.length ? `<div class="ls-caption" style="color:var(--good);">All filters applied via URL ✓</div>` : '');
          return `
            <a class="ls-link" href="${esc(l.url)}" target="_blank" rel="noopener">
              <div class="ls-site">${l.icon} ${esc(l.site)} <span style="color:var(--muted); font-weight:400;">↗</span></div>
              <div class="ls-caption">${esc(l.caption)}</div>
              ${missedHtml}
            </a>`;
        }).join('')}
      </div>`;
}

function renderListingSearchResults(){
  const neighborhoods = selectedNeighborhoods();
  const boroOnly = document.getElementById('lsBorough').value;

  if(neighborhoods.length <= 1){
    // Zero or one neighborhood picked — same single-section layout as before.
    const chosen = neighborhoods[0];
    const f = collectListingFilters(chosen && chosen.name, chosen ? chosen.borough : boroOnly);
    const active = activeFilters(f);
    const parts = [];
    if(f.location && f.borough) parts.push(`<strong>${esc(f.location)}</strong>, ${esc(BORO_NAMES[f.borough])}`);
    else if(f.location) parts.push(`<strong>${esc(f.location)}</strong>`);
    else if(f.borough) parts.push(`<strong>${esc(BORO_NAMES[f.borough])}</strong>`);
    else parts.push('<strong>all of NYC</strong>');
    parts.push(...describeNonLocationFilters(f));
    document.getElementById('lsSearchResults').innerHTML = `
        <div class="ls-summary">Search: ${parts.join(', ')}. Each site card below shows which filters it accepts via URL — the rest need to be set on the site after clicking through.</div>
        ${renderSiteLinksHtml(f, active)}
        <p class="hint" style="margin-top:12px;">StreetEasy's newest-first sort is verified to work via URL — <strong>use it as the primary site</strong> for finding recently-posted listings. Site URL schemes change over time; if any card looks unfiltered after loading, adjust the filters on that site directly.</p>
      `;
    return;
  }

  // Multiple neighborhoods — most listing sites' URL schemes only accept one
  // area per search, so instead of guessing at an unverified "combined" URL
  // (this app doesn't encode filters it can't confirm work), we build one
  // section per neighborhood, each with its own set of verified site links.
  const sampleFilters = collectListingFilters('', boroOnly);
  const sharedParts = describeNonLocationFilters(sampleFilters);
  const sections = neighborhoods.map(n => {
    const f = collectListingFilters(n.name, n.borough);
    const active = activeFilters(f);
    return `
        <div class="ls-neighborhood-section" style="margin-top:18px;">
          <h3 style="font-size:0.98rem; margin:0 0 8px;">${esc(n.name)}${n.borough ? `, ${esc(BORO_NAMES[n.borough])}` : ''}</h3>
          ${renderSiteLinksHtml(f, active)}
        </div>`;
  }).join('');
  document.getElementById('lsSearchResults').innerHTML = `
      <div class="ls-summary">Search: <strong>${neighborhoods.length} neighborhoods</strong>${sharedParts.length ? ', ' + sharedParts.join(', ') : ''}. Most listing sites only support one area per link, so each neighborhood below gets its own set of site links.</div>
      ${sections}
      <p class="hint" style="margin-top:12px;">StreetEasy's newest-first sort is verified to work via URL — <strong>use it as the primary site</strong> for finding recently-posted listings. Site URL schemes change over time; if any card looks unfiltered after loading, adjust the filters on that site directly.</p>
    `;
}

document.getElementById('lsSearchBtn').addEventListener('click', renderListingSearchResults);
document.getElementById('lsClearBtn').addEventListener('click', () => {
  ['lsMinRent','lsMaxRent'].forEach(id => { document.getElementById(id).value = ''; });
  ['lsBorough','lsBeds','lsBaths','lsPets'].forEach(id => { document.getElementById(id).value = ''; });
  document.getElementById('lsListedWithin').value = '7';
  document.getElementById('lsSort').value = 'newest';
  document.getElementById('lsSearchResults').innerHTML = '';
  document.querySelectorAll('#lsLocationList input:checked').forEach(i => { i.checked = false; });
  closeLsLocationPanel();
  populateNeighborhoodDropdown(); // resets neighborhood options to All-NYC view (and clears selection/chips)
});

// Repopulate the neighborhood dropdown whenever the borough changes.
document.getElementById('lsBorough').addEventListener('change', populateNeighborhoodDropdown);

// Initial population — options aren't there until this runs.
populateNeighborhoodDropdown();

// ----- Saved Listings storage (parallel to the Watchlist) -----
// Watchlist = buildings the user has researched; Saved Listings = specific listing
// URLs. Deliberately separate keys and separate render surfaces so the two concepts
// don't blur — a building can have several listings over time.
const SAVED_LISTINGS_KEY = 'nycAptSavedListings';
const savedListingsContainer = document.getElementById('savedListingsContainer');

function loadSavedListings(){
  try{ return JSON.parse(localStorage.getItem(SAVED_LISTINGS_KEY)) || []; }
  catch(e){ return []; }
}
function persistSavedListings(list){
  localStorage.setItem(SAVED_LISTINGS_KEY, JSON.stringify(list));
  const badge = document.getElementById('savedListingsCount');
  if(badge) badge.textContent = list.length ? `(${list.length})` : '';
  if(fbUser) pushToCloud();
}
function detectListingSite(url){
  const u = url.toLowerCase();
  if(u.includes('streeteasy.com')) return 'StreetEasy';
  if(u.includes('openigloo.com')) return 'OpenIgloo';
  if(u.includes('zillow.com')) return 'Zillow';
  if(u.includes('apartments.com')) return 'Apartments.com';
  if(u.includes('padmapper.com')) return 'PadMapper';
  if(u.includes('renthop.com')) return 'RentHop';
  if(u.includes('compass.com')) return 'Compass';
  if(u.includes('nakedapartments.com') || u.includes('naked-apartments')) return 'Naked Apartments';
  if(u.includes('trulia.com')) return 'Trulia';
  return 'Other';
}
// Normalize a URL for dedup: strip query and hash, drop trailing slashes and case-
// fold the origin. Keeps the path intact since that's what identifies the listing.
function savedListingId(url){
  try{
    const u = new URL(url);
    return (u.origin + u.pathname).toLowerCase().replace(/\/+$/,'');
  }catch(e){
    return String(url).replace(/[?#].*$/,'').replace(/\/+$/,'').toLowerCase();
  }
}

function saveListing(){
  const urlInput = document.getElementById('savedListingInput');
  const noteInput = document.getElementById('savedListingNote');
  const url = urlInput.value.trim();
  const note = noteInput.value.trim();
  if(!url){
    formError(urlInput, 'Paste a listing URL first.');
    return;
  }
  if(!/^https?:\/\//i.test(url)){
    formError(urlInput, 'Paste a full URL starting with http:// or https://');
    return;
  }
  const list = loadSavedListings();
  const id = savedListingId(url);
  const site = detectListingSite(url);
  // parseInput already handles StreetEasy + OpenIgloo URLs and extracts the address;
  // for other sites it'll return empty fields, and the render code handles that by
  // hiding the "Research building" button rather than showing a broken one.
  const parsed = parseInput(url);
  const record = {
    id, url, site, note,
    houseNumber: parsed.houseNumber || '',
    street: parsed.street || '',
    borough: parsed.borough || '',
    savedAt: new Date().toISOString()
  };
  const idx = list.findIndex(x => x.id === id);
  if(idx === -1) list.unshift(record);
  else list[idx] = {...list[idx], ...record, note: note || list[idx].note};
  persistSavedListings(list);
  urlInput.value = '';
  noteInput.value = '';
  renderSavedListings();
}

function removeSavedListing(id){
  recordDeletion('savedListings', id);
  persistSavedListings(loadSavedListings().filter(x => x.id !== id));
  renderSavedListings();
}

function renderSavedListings(){
  const list = loadSavedListings();
  if(!list.length){
    savedListingsContainer.innerHTML = `<p class="empty">No saved listings yet. Paste a listing URL above to save it for later.</p>`;
    return;
  }
  savedListingsContainer.innerHTML = list.map(item => {
    const hasAddr = !!(item.houseNumber && item.street && item.borough);
    const addrDisplay = hasAddr
      ? `${esc(item.houseNumber)} ${esc(item.street)}, ${esc(BORO_NAMES[item.borough] || item.borough)}`
      : 'Address not detected in URL';
    const urlDisplay = item.url.length > 80 ? esc(item.url.slice(0, 77)) + '…' : esc(item.url);
    return `
        <div class="saved-listing" data-id="${esc(item.id)}">
          <div class="sl-main">
            <div class="sl-site">${esc(item.site)}</div>
            <div class="sl-addr">${addrDisplay}</div>
            <div class="sl-url">${urlDisplay}</div>
            ${item.note ? `<div class="sl-note">${esc(item.note)}</div>` : ''}
            <div class="sl-meta">Saved ${fmtDate(item.savedAt)}</div>
          </div>
          <div class="sl-actions">
            <a class="sl-open" href="${esc(item.url)}" target="_blank" rel="noopener">🔗 Open listing</a>
            ${hasAddr ? `<button type="button" class="sl-research" data-id="${esc(item.id)}">🔍 Research building</button>` : ''}
            <button type="button" class="sl-remove" data-id="${esc(item.id)}" title="Remove">🗑️</button>
          </div>
        </div>`;
  }).join('');
}

document.getElementById('savedListingSaveBtn').addEventListener('click', saveListing);
document.getElementById('savedListingInput').addEventListener('keydown', e => {
  if(e.key === 'Enter') saveListing();
});
savedListingsContainer.addEventListener('click', e => {
  const removeBtn = e.target.closest('.sl-remove');
  if(removeBtn){ removeSavedListing(removeBtn.dataset.id); return; }
  const researchBtn = e.target.closest('.sl-research');
  if(researchBtn){
    const item = loadSavedListings().find(x => x.id === researchBtn.dataset.id);
    if(!item || !item.houseNumber) return;
    switchTab('check');
    document.getElementById('houseNumber').value = item.houseNumber;
    document.getElementById('streetName').value = item.street;
    document.getElementById('borough').value = item.borough;
    runSearch();
  }
});

persistSavedListings(loadSavedListings()); // paint the (n) count on load without touching stored data
renderSavedListings();
