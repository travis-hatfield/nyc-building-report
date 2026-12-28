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

const boroSlug = {MANHATTAN:'manhattan', BROOKLYN:'brooklyn', QUEENS:'queens', BRONX:'bronx', 'STATEN ISLAND':'staten-island'};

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
  location: 'neighborhood', beds: 'bedrooms', baths: 'bathrooms', price: 'price',
  pets: 'pets', sort: 'sort order', listedWithin: 'listing date'
};
function activeFilters(f){
  const out = [];
  if(f.location) out.push('location');
  if(f.beds !== '' && f.beds != null) out.push('beds');
  if(f.baths) out.push('baths');
  if(f.minRent || f.maxRent) out.push('price');
  if(f.pets) out.push('pets');
  if(f.sort && f.sort !== 'default') out.push('sort');
  if(f.listedWithin && Number(f.listedWithin) > 0) out.push('listedWithin');
  return out;
}

// Each URL builder returns {url, encoded: string[]}. encoded lists the filters that are
// really in the URL; anything active but missing from it is shown as "Set on-site: ...".
// Only put in a form that was seen working on the site itself (all checked in a browser
// Dec 28 2026). A wrong one is worse than none: StreetEasy and Apartments.com answer 404,
// PadMapper drops the visitor in San Francisco, RentHop and OpenIgloo show the whole city.

// Where a site's slug for a neighborhood differs from slugifyLoc(name). null means the
// site has no page for it, so the link covers the borough and says so.
const SE_HOOD_SLUGS = {
  'gramercy':'gramercy-park', 'harlem':'central-harlem', 'hell-s-kitchen':'hells-kitchen',
  'lower-east-side':'les', 'morningside-heights':'morningside', 'sugar-hill':'hamilton-heights',
  'theater-district':'midtown-west', 'times-square':'midtown-west', 'sea-gate':'seagate',
  'rockaway-beach':'rockaway-all', 'sunnyside':'sunnyside-queens', 'co-op-city':'coop-city',
  'prince-s-bay':'princes-bay', 'st-george':'saint-george',
  'bay-terrace':'bay-terrace-queens', // plain bay-terrace is the one on Staten Island
  'clason-point':null, 'foxhurst':null, 'livingston':null
};
const OI_HOOD_SLUGS = {
  'gramercy':'gramercy-park', 'harlem':'central-harlem', 'hell-s-kitchen':'hells-kitchen',
  'stuyvesant-town':'stuyvesant-townpcv', 'sugar-hill':'hamilton-heights',
  'theater-district':'midtown-west', 'times-square':'midtown-west', 'sea-gate':'seagate',
  'rockaway-beach':'rockaway-all', 'prince-s-bay':'princes-bay', 'st-george':'saint-george',
  'bay-terrace':'bay-terrace-queens',
  'clason-point':null, 'foxhurst':null, 'livingston':null
};
const RH_HOOD_SLUGS = {
  'flatiron':'flatiron-district', 'gramercy':'gramercy-park', 'hell-s-kitchen':'hells-kitchen',
  'prince-s-bay':'princes-bay', 'stuyvesant-town':'stuyvesant-town-peter-cooper-village',
  'sugar-hill':'hamilton-heights', 'times-square':'theater-district',
  'midtown-west':null, 'fordham':null, 'tremont':null, 'woodlawn':null
};
const ZW_HOOD_SLUGS = {
  'central-harlem':'harlem', 'hell-s-kitchen':'hells-kitchen', 'prince-s-bay':'princes-bay',
  'sugar-hill':'hamilton-heights', 'theater-district':'midtown-west', 'times-square':'midtown-west',
  'battery-park-city':null, 'sea-gate':null, 'vinegar-hill':null, 'fordham':null,
  'foxhurst':null, 'throgs-neck':null, 'livingston':null
};
function hoodSlug(name, aliases){
  if(!name) return null;
  const slug = slugifyLoc(name);
  return slug in aliases ? aliases[slug] : slug;
}
const hasBeds = f => f.beds !== '' && f.beds != null;

// StreetEasy: pipe-separated path segments, with "or more" written as >=.
const SE_SORTS = {newest:'listed_desc', 'price-asc':'price_asc', 'price-desc':'price_desc'};
function buildStreetEasyUrl(f){
  const hood = hoodSlug(f.location, SE_HOOD_SLUGS);
  const loc = hood || boroSlug[f.borough] || 'nyc';
  const encoded = hood ? ['location'] : [];
  const path = [];
  if(f.minRent || f.maxRent){
    path.push(`price:${f.minRent||''}-${f.maxRent||''}`);
    encoded.push('price');
  }
  if(hasBeds(f)){
    path.push(f.beds === '4' ? 'beds%3E=4' : `beds:${f.beds}`);
    encoded.push('beds');
  }
  if(f.baths){ path.push(`baths%3E=${f.baths}`); encoded.push('baths'); }
  const sort = SE_SORTS[f.sort];
  if(sort) encoded.push('sort');
  return {url: `https://streeteasy.com/for-rent/${loc}${path.length ? '/' + path.join('%7C') : ''}${sort ? '?sort_by=' + sort : ''}`, encoded};
}

// Zillow: filters travel as JSON in searchQueryState. The area has to be a page Zillow
// has: a free-text search it can't read reopens the visitor's previous area.
const ZILLOW_SORTS = {newest:'days', 'price-asc':'paymenta', 'price-desc':'paymentd'};
function buildZillowUrl(f){
  const hood = f.borough ? hoodSlug(f.location, ZW_HOOD_SLUGS) : null;
  const encoded = hood ? ['location'] : [];
  const state = {fr:{value:true}};
  ['fsba','fsbo','nc','cmsn','auc','fore'].forEach(k => { state[k] = {value:false}; }); // for-sale types
  if(f.minRent || f.maxRent){
    state.mp = {};
    if(f.minRent) state.mp.min = Number(f.minRent);
    if(f.maxRent) state.mp.max = Number(f.maxRent);
    encoded.push('price');
  }
  if(hasBeds(f)){
    state.beds = {min: Number(f.beds)};
    if(f.beds !== '4') state.beds.max = Number(f.beds);
    encoded.push('beds');
  }
  if(f.baths){ state.baths = {min: Number(f.baths)}; encoded.push('baths'); }
  if(f.pets === 'cats'){ state.cat = {value:true}; encoded.push('pets'); }
  if(f.listedWithin === '7'){ state.doz = {value:'7'}; encoded.push('listedWithin'); }
  if(ZILLOW_SORTS[f.sort]){ state.sort = {value: ZILLOW_SORTS[f.sort]}; encoded.push('sort'); }
  // Manhattan neighborhoods sit under new-york, but the borough page is manhattan-ny.
  const loc = hood ? `${hood}-${f.borough === 'MANHATTAN' ? 'new-york' : boroSlug[f.borough]}-ny`
    : f.borough ? `${boroSlug[f.borough]}-ny` : 'new-york-ny';
  const query = Object.keys(state).length > 7 ? '?searchQueryState=' + encodeURIComponent(JSON.stringify({filterState: state})) : '';
  return {url: `https://www.zillow.com/${loc}/rentals/${query}`, encoded};
}

// OpenIgloo: the same pipe-separated style as StreetEasy. 4 means 4 or more here.
function buildOpenIglooUrl(f){
  const encoded = [];
  const path = [];
  if(f.borough) path.push(`borough:${f.borough === 'BRONX' ? 'the-bronx' : boroSlug[f.borough]}`);
  const hood = hoodSlug(f.location, OI_HOOD_SLUGS);
  if(hood){ path.push(`nbr:${hood}`); encoded.push('location'); }
  if(f.minRent || f.maxRent){ path.push(`price:${f.minRent||''}-${f.maxRent||''}`); encoded.push('price'); }
  if(hasBeds(f)){ path.push(`bedrooms:${f.beds}`); encoded.push('beds'); }
  return {url: `https://www.openigloo.com/listings${path.length ? '/' + path.join('%7C') : ''}`, encoded};
}

// Rent as Apartments.com and PadMapper write it in words: under-3500, over-2000.
function rentWords(f, range){
  if(f.minRent && f.maxRent) return range;
  return f.maxRent ? `under-${f.maxRent}` : `over-${f.minRent}`;
}

// Apartments.com: every filter goes in one hyphen-joined segment. Borough only, because
// it has pages for some neighborhoods and a 404 for the rest.
function buildApartmentsComUrl(f){
  const loc = f.borough ? `${boroSlug[f.borough]}-ny` : 'new-york-ny';
  const words = [];
  const encoded = [];
  if(hasBeds(f)){
    words.push(f.beds === '0' ? 'studios' : f.beds === '4' ? 'min-4-bedrooms' : `${f.beds}-bedrooms`);
    encoded.push('beds');
  }
  if(f.baths === '2' && f.beds !== '0'){ words.push('2-bathrooms'); encoded.push('baths'); }
  if(f.minRent || f.maxRent){
    words.push(rentWords(f, `${f.minRent}-to-${f.maxRent}`));
    encoded.push('price');
  }
  if(f.pets === 'any'){ words.push('pet-friendly'); encoded.push('pets'); }
  return {url: `https://www.apartments.com/${loc}/${words.length ? words.join('-') + '/' : ''}`, encoded};
}

// PadMapper: borough only, one path segment per filter. 4+ bedrooms is left out because
// its form is not known, and a segment PadMapper can't read sends people to San Francisco.
function buildPadMapperUrl(f){
  const boro = f.borough === 'BRONX' ? 'the-bronx' : boroSlug[f.borough] || 'new-york';
  const segments = ['apartments', `${boro}-ny`];
  const encoded = [];
  if(hasBeds(f) && f.beds !== '4'){
    segments.push(f.beds === '0' ? 'studios' : `${f.beds}-beds`);
    encoded.push('beds');
  }
  if(f.minRent || f.maxRent){
    segments.push(rentWords(f, `price-${f.minRent},${f.maxRent}`));
    encoded.push('price');
  }
  if(f.pets === 'any'){ segments.push('pet-friendly'); encoded.push('pets'); }
  let query = '';
  if(f.baths === '2'){ query = '?bathrooms=2'; encoded.push('baths'); }
  return {url: `https://www.padmapper.com/${segments.join('/')}${query}`, encoded};
}

// RentHop: 0 bedrooms is a studio and 4 means 4 or more. It can't sort by newest.
function buildRentHopUrl(f){
  const hood = hoodSlug(f.location, RH_HOOD_SLUGS);
  const area = hood || boroSlug[f.borough];
  const encoded = hood ? ['location'] : [];
  const params = new URLSearchParams();
  if(area) params.set('areas', `${area}-new-york-ny`);
  if(f.minRent) params.set('min_price', f.minRent);
  if(f.maxRent) params.set('max_price', f.maxRent);
  if(f.minRent || f.maxRent) encoded.push('price');
  if(hasBeds(f)){ params.set('bedrooms[]', f.beds); encoded.push('beds'); }
  if(f.baths === '1' || f.baths === '2'){ params.set('bathrooms', f.baths); encoded.push('baths'); }
  const pet = {cats:'Cats Allowed', dogs:'Dogs Allowed'}[f.pets];
  if(pet){ params.set('features[]', pet); encoded.push('pets'); }
  const q = params.toString();
  return {url: `https://www.renthop.com/search${q ? '?' + q : ''}`, encoded};
}

// Catch-all: a Google search phrased so the top results are typically listing pages.
function buildGoogleListingSearchUrl(f){
  const parts = ['apartments for rent'];
  const encoded = [];
  if(f.location){ parts.push(f.location); encoded.push('location'); }
  if(f.borough) parts.push(BORO_NAMES[f.borough]);
  if(!f.location && !f.borough) parts.push('NYC');
  if(f.beds === '0'){ parts.push('studio'); encoded.push('beds'); }
  else if(f.beds){ parts.push(`${f.beds}${f.beds === '4' ? '+' : ''} bedroom`); encoded.push('beds'); }
  if(f.baths){ parts.push(`${f.baths}+ bath`); encoded.push('baths'); }
  if(f.minRent && f.maxRent) parts.push(`$${f.minRent} to $${f.maxRent}`);
  else if(f.maxRent) parts.push(`under $${f.maxRent}`);
  else if(f.minRent) parts.push(`over $${f.minRent}`);
  if(f.minRent || f.maxRent) encoded.push('price');
  if(f.pets){ parts.push({cats:'cats allowed', dogs:'dogs allowed'}[f.pets] || 'pets allowed'); encoded.push('pets'); }
  if(f.sort === 'newest'){ parts.push('new listings'); encoded.push('sort'); }
  if(f.listedWithin && Number(f.listedWithin) > 0){
    parts.push(`posted last ${f.listedWithin} days`);
    encoded.push('listedWithin');
  }
  return {url: `https://www.google.com/search?q=${encodeURIComponent(parts.join(' '))}`, encoded};
}

function buildListingSearchLinks(f){
  return [
    {site:'StreetEasy', caption:'Most NYC listings, and the best filter support', ...buildStreetEasyUrl(f)},
    {site:'OpenIgloo', caption:'Includes tenant reviews of buildings', ...buildOpenIglooUrl(f)},
    {site:'Zillow', caption:'Big inventory across every borough', ...buildZillowUrl(f)},
    {site:'Apartments.com', caption:'National platform, mostly larger buildings', ...buildApartmentsComUrl(f)},
    {site:'PadMapper', caption:'Map first, gathers from several sources', ...buildPadMapperUrl(f)},
    {site:'RentHop', caption:'Ranks listings by quality', ...buildRentHopUrl(f)},
    {site:'Google', caption:'Catch-all that turns up smaller brokerages', ...buildGoogleListingSearchUrl(f)}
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
            : (active.length ? `<div class="ls-caption" style="color:var(--good);">Your whole search is in this link ✓</div>` : '');
          return `
            <a class="ls-link" href="${esc(l.url)}" target="_blank" rel="noopener">
              <div class="ls-site">${esc(l.site)} <span style="color:var(--muted); font-weight:400;">↗</span></div>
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
        <div class="ls-summary">Search: ${parts.join(', ')}. Each card opens that site with as much of your search filled in as it allows, and lists anything left to set there.</div>
        ${renderSiteLinksHtml(f, active)}
        <p class="hint" style="margin-top:12px;">Start with <strong>StreetEasy</strong> for recent listings. Sites change their links over time, so if a page looks unfiltered, set the filters there.</p>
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
      <div class="ls-summary">Search: <strong>${neighborhoods.length} neighborhoods</strong>${sharedParts.length ? ', ' + sharedParts.join(', ') : ''}. Most sites take one area per link, so each neighborhood has its own set.</div>
      ${sections}
      <p class="hint" style="margin-top:12px;">Start with <strong>StreetEasy</strong> for recent listings. Sites change their links over time, so if a page looks unfiltered, set the filters there.</p>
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
  const rentInput = document.getElementById('savedListingRent');
  const bedsInput = document.getElementById('savedListingBeds');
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
    rent: parseRent(rentInput.value), beds: bedsInput.value,
    savedAt: new Date().toISOString(), updatedAt: new Date().toISOString()
  };
  const idx = list.findIndex(x => x.id === id);
  if(idx === -1) list.unshift(record);
  else list[idx] = {...list[idx], ...record, note: note || list[idx].note,
    rent: record.rent || list[idx].rent || '', beds: record.beds || list[idx].beds || ''};
  persistSavedListings(list);
  urlInput.value = '';
  noteInput.value = '';
  rentInput.value = '';
  bedsInput.value = '';
  renderSavedListings();
}

function removeSavedListing(id){
  recordDeletion('savedListings', id);
  persistSavedListings(loadSavedListings().filter(x => x.id !== id));
  renderSavedListings();
}

const LISTING_STATUSES = [
  ['interested', 'Interested'], ['booked', 'Tour booked'], ['toured', 'Toured'],
  ['applied', 'Applied'], ['passed', 'Passed']
];
const LISTING_BEDS = [['', 'Beds'], ['0', 'Studio'], ['1', '1 bed'], ['2', '2 beds'], ['3', '3 beds'], ['4', '4+ beds']];
const optionsHtml = (pairs, chosen) => pairs.map(([v, label]) =>
  `<option value="${v}"${v === chosen ? ' selected' : ''}>${label}</option>`).join('');
const listingStatus = item => LISTING_STATUSES.some(([v]) => v === item.status) ? item.status : 'interested';
// Rent as typed ("$3,200") to a whole number, or '' when there isn't one.
function parseRent(text){
  const n = Math.round(Number(String(text).replace(/[$,\s]/g, '')));
  return n > 0 && n < 1000000 ? n : '';
}

// How the list is shown. Kept for the visit only.
const savedView = {sort:'saved', status:''};
const SAVED_SORTS = {
  saved: (a, b) => String(b.savedAt || '').localeCompare(String(a.savedAt || '')),
  rent: (a, b) => (a.rent || Infinity) - (b.rent || Infinity) || 0,
  status: (a, b) => {
    const at = i => LISTING_STATUSES.findIndex(([v]) => v === listingStatus(i));
    // Furthest along first, with the ones passed on last.
    const rank = i => listingStatus(i) === 'passed' ? 9 : -at(i);
    return rank(a) - rank(b);
  }
};

function savedListingsBar(list){
  if(list.length < 2) return '';
  const counts = LISTING_STATUSES.map(([v, label]) => [v, label, list.filter(i => listingStatus(i) === v).length]).filter(c => c[2]);
  const rents = list.filter(i => i.rent && listingStatus(i) !== 'passed').map(i => i.rent);
  const range = rents.length > 1 ? `${fmtMoney(Math.min(...rents))} to ${fmtMoney(Math.max(...rents))} a month` : '';
  return `<div class="sl-bar">
      <label>Show <select id="slFilter"><option value="">All ${list.length}</option>${counts.map(([v, label, n]) => `<option value="${v}"${v === savedView.status ? ' selected' : ''}>${label} (${n})</option>`).join('')}</select></label>
      <label>Sort by <select id="slSort">${optionsHtml([['saved','Newest saved'],['rent','Lowest rent'],['status','Furthest along']], savedView.sort)}</select></label>
      ${range ? `<span class="sl-range">${range}</span>` : ''}
    </div>`;
}

function renderSavedListings(){
  const list = loadSavedListings();
  if(!list.length){
    savedListingsContainer.innerHTML = `<p class="empty">No saved listings yet. Paste a listing URL above to save it for later.</p>`;
    return;
  }
  // The last listing with the chosen status may have moved on.
  if(!list.some(i => listingStatus(i) === savedView.status)) savedView.status = '';
  const shown = list.filter(i => !savedView.status || listingStatus(i) === savedView.status).sort(SAVED_SORTS[savedView.sort]);
  savedListingsContainer.innerHTML = savedListingsBar(list) + shown.map(item => {
    const hasAddr = !!(item.houseNumber && item.street && item.borough);
    const addrDisplay = hasAddr
      ? `${esc(item.houseNumber)} ${esc(item.street)}, ${esc(BORO_NAMES[item.borough] || item.borough)}`
      : 'Address not detected in URL';
    const urlDisplay = item.url.length > 80 ? esc(item.url.slice(0, 77)) + '…' : esc(item.url);
    const status = listingStatus(item);
    const name = hasAddr ? addrDisplay : `this ${esc(item.site)} listing`;
    return `
        <div class="saved-listing" data-id="${esc(item.id)}" data-status="${status}">
          <div class="sl-main">
            <div class="sl-site">${esc(item.site)}</div>
            <div class="sl-addr">${addrDisplay}</div>
            <div class="sl-url">${urlDisplay}</div>
            <div class="sl-facts">
              <input type="text" inputmode="numeric" data-field="rent" value="${item.rent ? esc(fmtMoney(item.rent)) : ''}" placeholder="Rent" aria-label="Monthly rent for ${name}">
              <select data-field="beds" aria-label="Bedrooms for ${name}">${optionsHtml(LISTING_BEDS, String(item.beds ?? ''))}</select>
              <select data-field="status" aria-label="Status of ${name}">${optionsHtml(LISTING_STATUSES, status)}</select>
            </div>
            ${item.note ? `<div class="sl-note">${esc(item.note)}</div>` : ''}
            <div class="sl-meta">Saved ${fmtDate(item.savedAt)}</div>
          </div>
          <div class="sl-actions">
            <a class="sl-open" href="${esc(item.url)}" target="_blank" rel="noopener">🔗 Open listing</a>
            ${hasAddr ? `<button type="button" class="sl-research" data-id="${esc(item.id)}">🔍 Research building</button>` : ''}
            <button type="button" class="sl-remove" data-id="${esc(item.id)}" title="Remove" aria-label="Remove ${name}">🗑️</button>
          </div>
        </div>`;
  }).join('');
}

function updateSavedListing(id, changes){
  persistSavedListings(loadSavedListings().map(x => x.id === id ? {...x, ...changes, updatedAt: new Date().toISOString()} : x));
}
savedListingsContainer.addEventListener('change', e => {
  if(e.target.id === 'slFilter'){ savedView.status = e.target.value; renderSavedListings(); document.getElementById('slFilter')?.focus(); return; }
  if(e.target.id === 'slSort'){ savedView.sort = e.target.value; renderSavedListings(); document.getElementById('slSort')?.focus(); return; }
  const card = e.target.closest('.saved-listing'), field = e.target.dataset.field;
  if(!card || !field) return;
  const value = field === 'rent' ? parseRent(e.target.value) : e.target.value;
  updateSavedListing(card.dataset.id, {[field]: value});
  // Only this card and the bar change, so the list doesn't jump while it's being filled in.
  if(field === 'rent') e.target.value = value ? fmtMoney(value) : '';
  if(field === 'status') card.dataset.status = value;
  const bar = savedListingsContainer.querySelector('.sl-bar');
  if(bar) bar.outerHTML = savedListingsBar(loadSavedListings());
});

document.getElementById('savedListingSaveBtn').addEventListener('click', saveListing);
['savedListingInput', 'savedListingRent', 'savedListingNote'].forEach(id => {
  document.getElementById(id).addEventListener('keydown', e => { if(e.key === 'Enter') saveListing(); });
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
