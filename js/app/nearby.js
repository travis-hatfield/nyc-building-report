// What's Nearby: Leaflet map and OpenStreetMap points of interest.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- What's Nearby: Leaflet map + OpenStreetMap POIs ----------
// Both geocoding (Nominatim) and POI search (Overpass) are free, no-key APIs from
// the OpenStreetMap ecosystem. Nominatim asks callers to set a descriptive
// User-Agent and stay under 1 req/sec — we're well below that (one geocode per
// user click). Overpass tolerates browser-origin queries, so no proxy needed.

const NEARBY_CATEGORIES = {
  transit:    {icon:'🚇', label:'Transit', color:'#1976d2'},
  busstop:    {icon:'🚌', label:'Bus Stops', color:'#1565c0'},
  bikeshare:  {icon:'🚲', label:'Citi Bike', color:'#00acc1'},
  coffee:     {icon:'☕', label:'Coffee', color:'#795548'},
  grocery:    {icon:'🛒', label:'Groceries', color:'#43a047'},
  attractions:{icon:'🎭', label:'Attractions', color:'#8e24aa'},
  parks:      {icon:'🌳', label:'Parks', color:'#2e7d32'},
  laundry:    {icon:'🧺', label:'Laundromats', color:'#00897b'},
  nightlife:  {icon:'🍸', label:'Bars & Nightlife', color:'#d81b60'}
};

// Overpass query fragments per category — kept in one place so it's easy to see
// what OSM tags we're relying on for each category. Anything tagged in OSM but
// not listed here won't show up on the map — the tradeoff is completeness vs.
// noise (adding e.g. `amenity:fast_food` under coffee would surface McDonald's,
// which isn't the "coffee shops" the user asked for).
// `nw` matches nodes and ways (buildings and areas) in one statement.
const OVERPASS_TAGS = {
  // Subway, LIRR, Metro-North, PATH and Staten Island Railway stations, plus ferry landings.
  transit:    ['node["railway"~"^(station|halt)$"]',
               'node["public_transport"="station"]["subway"="yes"]',
               'nw["amenity"="ferry_terminal"]'],
  // Curbside stops only. `amenity=bus_station` is a terminal or depot.
  busstop:    ['node["highway"="bus_stop"]'],
  // Tagged amenity=bicycle_rental whoever runs it, which in NYC is nearly all Citi Bike.
  bikeshare:  ['nw["amenity"="bicycle_rental"]'],
  coffee:     ['nw["amenity"="cafe"]'],
  // Real grocery shopping only. `convenience` and `deli` are left out: they flooded the
  // results with corner stores. Big-box stores with a grocery section are tagged
  // department_store or wholesale, so those come in by name.
  grocery:    ['nw["shop"~"^(supermarket|greengrocer|health_food)$"]',
               'nw["shop"~"^(department_store|wholesale)$"]["name"~"Target|Walmart|Costco|Wegmans",i]'],
  attractions:['nw["tourism"~"^(attraction|museum|artwork|viewpoint|gallery|theatre)$"]',
               'nw["amenity"="theatre"]'],
  // Named only: Bryant Park alone has dozens of flower beds mapped as nameless gardens.
  parks:      ['nwr["leisure"="park"]["name"]', 'way["leisure"="garden"]["name"]'],
  laundry:    ['nw["shop"~"^(laundry|dry_cleaning)$"]'],
  // Bars, pubs and nightclubs, as in "could be loud at night", not restaurants with a bar.
  nightlife:  ['nw["amenity"~"^(bar|pub|nightclub)$"]']
};
// The map draws the nearest this many of each type. A mile around Midtown has over 2,500
// places, which hides the streets and stalls phones.
const NEARBY_PINS_PER_CAT = 60;

let nearbyMap = null;           // Leaflet map instance
let nearbyLayers = {};          // per-category LayerGroup
let nearbyHomeMarker = null;    // the "you are here" pin
let nearbyCurrentCoords = null; // last geocoded lat/lon, for re-render on toggle
let nearbyCurrentPois = null;   // last Overpass result set, for re-render on toggle
let leafletLoadingPromise = null;
const nearbyPoiCache = new Map(); // "lat,lon,radius" -> {cats: Set<string>, pois: []} — only the categories actually fetched so far
let nearbyCacheKey = null; // cache key for whatever's currently shown, so toggling a category can fetch just that one

// Street map background for every map on the site. OpenStreetMap's own tiles need no
// key; CARTO's stopped working without one in 2026. Usage policy (keep the attribution
// visible, no bulk loading): https://operations.osmfoundation.org/policies/tiles/
function addBaseMap(L, map){
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, className: 'base-tiles',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors'
  }).addTo(map);
}
// Load Leaflet from a CDN on first use. Kept out of the initial page bundle
// because the map is optional — most sessions never open this tab.
function loadLeaflet(){
  if(window.L) return Promise.resolve(window.L);
  if(leafletLoadingPromise) return leafletLoadingPromise;
  leafletLoadingPromise = new Promise((resolve, reject) => {
    const css = document.createElement('link');
    css.rel = 'stylesheet';
    css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
    css.integrity = 'sha256-p4NxAoJBhIIN+hmNHrzRCf9tD/miZyoHS5obTRR9BMY=';
    css.crossOrigin = '';
    document.head.appendChild(css);
    const js = document.createElement('script');
    js.src = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js';
    js.integrity = 'sha256-20nQCchB9co0qIjJZRGuk2/Z9VM+kNiyxNV1lvTlZBo=';
    js.crossOrigin = '';
    js.onload = () => resolve(window.L);
    js.onerror = () => reject(new Error('Failed to load Leaflet from CDN'));
    document.head.appendChild(js);
  });
  return leafletLoadingPromise;
}

// Address → {lat, lon, displayName}. Tries NYC's own GeoSearch first (free,
// no key, NYC-tuned — understands "5 Ave" for "Fifth Avenue", forgiving of
// typos and abbreviations, and by definition can't return an out-of-NYC
// match by accident). Falls back to Nominatim if GeoSearch has nothing —
// covers the rare case of an address on the very edge of the mapped NYC
// planning-labs dataset, or a landmark name that GeoSearch doesn't index.
// fallback:false skips Nominatim, whose limit is one request a second: use it for lists.
async function geocodeAddress(address, {fallback = true} = {}){
  try{
    // For a place name, search answers with unrelated buildings ("Grand Central" gave Grand
    // Orient Garden in Brooklyn); autocomplete finds the place.
    const endpoint = /^\s*\d/.test(address) ? 'search' : 'autocomplete';
    const url = `https://geosearch.planninglabs.nyc/v2/${endpoint}?size=1&text=${encodeURIComponent(address)}`;
    const res = await fetch(url, {headers: {'Accept': 'application/json'}});
    if(res.ok){
      const data = await res.json();
      const f = (data.features || [])[0];
      if(f && f.geometry && Array.isArray(f.geometry.coordinates)){
        return {
          lat: Number(f.geometry.coordinates[1]),
          lon: Number(f.geometry.coordinates[0]),
          displayName: f.properties && f.properties.label,
          houseNumber: f.properties && f.properties.housenumber
        };
      }
    }
  }catch(_){ /* GeoSearch down or offline — fall through */ }
  if(!fallback) throw new Error('Address not found');
  // Fallback: OSM Nominatim, bounded to the NYC viewbox so it doesn't return
  // a same-named street from Newark or Yonkers.
  const nurl = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({
    q: address, format: 'json', limit: '1', countrycodes: 'us',
    viewbox: '-74.26,40.92,-73.68,40.48',
    bounded: '1'
  });
  const res = await fetch(nurl, {headers: {'Accept': 'application/json'}});
  if(!res.ok) throw new Error(`Geocoder ${res.status}`);
  const data = await res.json();
  if(!data.length) throw new Error('Address not found');
  return {
    lat: Number(data[0].lat), lon: Number(data[0].lon),
    displayName: data[0].display_name
  };
}

// Live NYC-specific autocomplete on any address input. Debounced (~180ms) so
// we don't hammer GeoSearch on every keystroke, aborts in-flight requests
// when the user keeps typing, and keyboard-navigable (↑/↓/Enter/Esc). No
// key, no auth — GeoSearch is NYC Planning Labs's public API. If it's ever
// unavailable this silently no-ops rather than blocking input.
const _geoAcMenus = new WeakSet();
// GeoSearch lists one building several times under different street spellings (BROADWAY and
// B'WAY). Keep one of each, preferring the spelling the city datasets use.
function uniqueSuggestions(feats){
  const byAddress = new Map();
  feats.forEach((f, i) => {
    const {housenumber, street, borough} = f.properties;
    const name = housenumber && street ? streetTokens(street).join(' ') : '';
    const key = name ? `${housenumber}|${name}|${borough}`.toUpperCase() : `#${i}`;
    if(!byAddress.has(key) || street.toUpperCase() === name) byAddress.set(key, f);
  });
  return [...byAddress.values()];
}
function attachGeoSearchAutocomplete(input, opts){
  if(!input || _geoAcMenus.has(input)) return;
  _geoAcMenus.add(input);
  opts = opts || {};
  const menu = document.createElement('div');
  menu.className = 'geo-autocomplete-menu';
  menu.hidden = true;
  // ARIA combobox wiring, so screen readers announce the suggestions and the
  // one picked with the arrow keys (focus stays in the input).
  menu.id = `geo-ac-${(input.id || 'input')}`;
  menu.setAttribute('role', 'listbox');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', menu.id);
  input.setAttribute('aria-expanded', 'false');
  document.body.appendChild(menu);
  let feats = [];
  let activeIdx = -1;
  let debounceTimer = null;
  let currentController = null;
  const hide = () => {
    menu.hidden = true; activeIdx = -1;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  };
  const position = () => {
    const r = input.getBoundingClientRect();
    menu.style.top = (r.bottom + window.scrollY + 4) + 'px';
    menu.style.left = (r.left + window.scrollX) + 'px';
    menu.style.width = Math.max(240, r.width) + 'px';
  };
  const render = () => {
    menu.innerHTML = feats.map((f, i) => {
      const label = (f.properties && f.properties.label) || '';
      const layer = (f.properties && f.properties.layer) || '';
      const hint = layer === 'venue' ? '📍' : layer === 'address' ? '🏠' : layer === 'street' ? '🛣️' : '📌';
      return `<div class="geo-item${i===activeIdx?' active':''}" id="${menu.id}-${i}" role="option" aria-selected="${i===activeIdx}" data-idx="${i}"><span class="geo-pin" aria-hidden="true">${hint}</span><span class="geo-label">${esc(label)}</span></div>`;
    }).join('');
    if(activeIdx >= 0) input.setAttribute('aria-activedescendant', `${menu.id}-${activeIdx}`);
    else input.removeAttribute('aria-activedescendant');
  };
  const doSelect = (i) => {
    const f = feats[i]; if(!f) return;
    input.value = (f.properties && f.properties.label) || input.value;
    hide();
    input.dispatchEvent(new Event('change', {bubbles: true}));
    if(opts.onSelect) opts.onSelect(f);
  };
  input.addEventListener('input', () => {
    const q = input.value.trim();
    clearTimeout(debounceTimer);
    if(q.length < 3){ hide(); return; }
    debounceTimer = setTimeout(async () => {
      if(currentController) currentController.abort();
      currentController = new AbortController();
      try{
        const res = await fetch(`https://geosearch.planninglabs.nyc/v2/autocomplete?size=6&text=${encodeURIComponent(q)}`, {signal: currentController.signal});
        if(!res.ok){ hide(); return; }
        const data = await res.json();
        feats = uniqueSuggestions((data.features || []).filter(f => f.properties && f.properties.label));
        // Answers can arrive after the search ran or another tab was opened.
        if(!feats.length || document.activeElement !== input){ hide(); return; }
        activeIdx = -1;
        render();
        position();
        menu.hidden = false;
        input.setAttribute('aria-expanded', 'true');
      }catch(e){ if(e.name !== 'AbortError'){ /* silent fail — autocomplete is progressive-enhancement */ } }
    }, 180);
  });
  input.addEventListener('keydown', (e) => {
    if(menu.hidden || !feats.length) return;
    if(e.key === 'ArrowDown'){ e.preventDefault(); activeIdx = Math.min(activeIdx+1, feats.length-1); render(); }
    else if(e.key === 'ArrowUp'){ e.preventDefault(); activeIdx = Math.max(activeIdx-1, 0); render(); }
    else if(e.key === 'Enter' && activeIdx >= 0){ e.preventDefault(); doSelect(activeIdx); }
    else if(e.key === 'Escape'){ hide(); }
  });
  input.addEventListener('blur', () => setTimeout(hide, 150));
  window.addEventListener('resize', position);
  window.addEventListener('scroll', () => { if(!menu.hidden) position(); }, {passive: true});
  menu.addEventListener('mousedown', (e) => {
    const item = e.target.closest('.geo-item');
    if(!item) return;
    e.preventDefault();
    doSelect(Number(item.dataset.idx));
  });
}

// The Overpass query goes through our own Vercel serverless proxy at
// /api/overpass instead of hitting the public mirrors directly from the
// browser. The mirrors' CORS headers are inconsistent (often stripped on the
// POST response), so browser fetches failed with "Failed to fetch" and users
// saw an empty map. The mirror list, the first-non-empty-answer-wins race and
// the one-retry logic all live in api/overpass.js (tested in
// tests/overpass.test.mjs); this client just calls the proxy once.
async function fetchOverpassViaProxy(query){
  const controller = new AbortController();
  // 45s total budget from the browser — the serverless function itself gives
  // each mirror 20s and does one full retry (worst case ~40s), plus a small
  // margin for Vercel cold-start + network.
  const timer = setTimeout(() => controller.abort(), 45000);
  try{
    // GET, so the edge and the browser can both cache the answer.
    const res = await fetch('/api/overpass?query=' + encodeURIComponent(query), {signal: controller.signal});
    clearTimeout(timer);
    if(!res.ok){
      let detail = '';
      try{ const j = await res.json(); detail = j.detail || j.error || ''; }catch(_){}
      throw new Error(`Overpass proxy returned ${res.status}${detail ? ' — ' + detail : ''}`);
    }
    const data = await res.json();
    return data.elements || [];
  }catch(e){
    clearTimeout(timer);
    if(e.name === 'AbortError') throw new Error('Overpass request timed out.');
    throw e;
  }
}

// Some mirrors refuse or time out on our server while answering a browser in two seconds
// (seen Dec 30 2026), so when the proxy fails or is slow the browser asks these itself.
// The overpass-api.de mirrors are not here: they block browser requests.
const OVERPASS_DIRECT = ['https://overpass.kumi.systems/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const OVERPASS_DIRECT_AFTER_MS = 4000;
// A busy mirror refuses at once (504) and may answer seconds later, so ask again after these waits.
const OVERPASS_DIRECT_WAITS_MS = [3000, 6000, 10000];
async function fetchOverpassDirect(url, query){
  const res = await fetch(url + '?data=' + encodeURIComponent(query), {signal: AbortSignal.timeout(20000)});
  if(!res.ok) throw new Error(`Overpass mirror returned ${res.status}`);
  const data = await res.json();
  // Empty can mean a mirror without its database, so leave "nothing here" to the proxy.
  if(!data.elements || !data.elements.length || /error/i.test(data.remark || '')) throw new Error('No answer from mirror');
  return data.elements;
}
async function fetchOverpassDirectWithRetry(query){
  for(let i = 0; ; i++){
    try{
      return await Promise.any(OVERPASS_DIRECT.map(url => fetchOverpassDirect(url, query)));
    }catch(e){
      if(i >= OVERPASS_DIRECT_WAITS_MS.length) throw e;
      await new Promise(r => setTimeout(r, OVERPASS_DIRECT_WAITS_MS[i]));
    }
  }
}
function fetchOverpass(query){
  return new Promise((resolve, reject) => {
    let direct = null;
    const goDirect = () => {
      if(!direct){
        direct = fetchOverpassDirectWithRetry(query);
        direct.then(resolve, () => {}); // every try failed: the proxy's answer decides
      }
      return direct;
    };
    const timer = setTimeout(goDirect, OVERPASS_DIRECT_AFTER_MS);
    fetchOverpassViaProxy(query).then(
      elements => { clearTimeout(timer); resolve(elements); },
      err => { clearTimeout(timer); goDirect().catch(() => {
        console.error(err);
        reject(Object.assign(new Error('The map service is busy right now. Wait a minute, then try again.'), {mapBusy: true}));
      }); });
  });
}

// Shortest distance in miles from a point to an outline (an array of {lat, lon}). Flat
// geometry is accurate enough at walking distances.
function milesToOutline(lat, lon, outline){
  const kx = 69 * Math.cos(lat * Math.PI / 180), ky = 69;
  const pts = outline.filter(Boolean).map(p => [(p.lon - lon) * kx, (p.lat - lat) * ky]);
  let best = pts.length ? Math.hypot(pts[0][0], pts[0][1]) : Infinity;
  for(let i = 1; i < pts.length; i++){
    const [ax, ay] = pts[i-1], dx = pts[i][0] - ax, dy = pts[i][1] - ay;
    const len2 = dx*dx + dy*dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax*dx + ay*dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t*dx, ay + t*dy));
  }
  return best;
}
// Which kind of stop a transit point is. Subway needs no label.
function transitKind(t){
  if(t.amenity === 'ferry_terminal') return 'Ferry';
  if(t.station === 'subway' || t.subway === 'yes') return '';
  const who = `${t.network || ''} ${t.operator || ''}`;
  if(/long island rail|LIRR/i.test(who)) return 'LIRR';
  if(/metro-?north/i.test(who)) return 'Metro-North';
  if(/\bPATH\b/.test(who)) return 'PATH';
  if(/staten island rail/i.test(who)) return 'Staten Island Railway';
  if(/airtrain/i.test(`${who} ${t.name || ''}`)) return 'AirTrain';
  return 'Train';
}

// Overpass query for POIs within a bounding box around the target address.
// We ask for all requested categories in one query (Overpass fans out internally
// faster than issuing sequential HTTP calls). `out center` returns just the
// centroid for ways (buildings with area), keeping the response small.
async function fetchNearbyPOIs(lat, lon, radiusMi, cats){
  // Bounding box in decimal degrees. 1 deg latitude ≈ 69 miles; longitude is
  // narrower at NYC's latitude, corrected by cos(lat).
  const latDelta = radiusMi / 69;
  const lonDelta = radiusMi / (69 * Math.cos(lat * Math.PI / 180));
  // Widened to a fixed grid of about 900 feet, so neighbors on a block send the same query
  // and share the cached answer. The exact radius is applied to the results below.
  const GRID = 0.0025;
  const snap = (v, round) => (round(v / GRID) * GRID).toFixed(4);
  const bbox = [snap(lat - latDelta, Math.floor), snap(lon - lonDelta, Math.floor),
    snap(lat + latDelta, Math.ceil), snap(lon + lonDelta, Math.ceil)].join(',');
  const select = list => list.flatMap(cat => (OVERPASS_TAGS[cat] || []).map(sel => `${sel};`)).join('');
  // Parks come with their outline, so distance is to the edge and not to the middle:
  // Central Park's center is over a mile from most of the blocks beside it.
  const others = cats.filter(c => c !== 'parks');
  const query = `[out:json][timeout:25][bbox:${bbox}];`
    + (others.length ? `(${select(others)});out center;` : '')
    + (cats.includes('parks') ? `(${select(['parks'])});out geom;` : '');
  const elements = await fetchOverpass(query);
  // Tag each element with its category based on which OSM tag it matched, so
  // the renderer can color-code without re-running the tag logic.
  const categorize = el => {
    const t = el.tags || {};
    if(t.railway === 'station' || t.railway === 'halt' || t.subway === 'yes' || t.amenity === 'ferry_terminal') return 'transit';
    if(t.highway === 'bus_stop') return 'busstop';
    if(t.amenity === 'bicycle_rental') return 'bikeshare';
    if(t.amenity === 'cafe') return 'coffee';
    if(t.shop && /^(supermarket|greengrocer|health_food)$/.test(t.shop)) return 'grocery';
    if(t.shop && /^(department_store|wholesale)$/.test(t.shop) &&
       t.name && /Target|Walmart|Costco|Wegmans/i.test(t.name)) return 'grocery';
    if(t.tourism && /^(attraction|museum|artwork|viewpoint|gallery|theatre)$/.test(t.tourism)) return 'attractions';
    if(t.amenity === 'theatre') return 'attractions';
    if(t.leisure === 'park' || t.leisure === 'garden') return 'parks';
    if(t.shop === 'laundry' || t.shop === 'dry_cleaning') return 'laundry';
    if(t.amenity && /^(bar|pub|nightclub)$/.test(t.amenity)) return 'nightlife';
    return null;
  };
  const pois = elements.map(el => {
    const c = categorize(el);
    const point = el.type === 'node' ? {lat: el.lat, lon: el.lon}
                : el.center ? {lat: el.center.lat, lon: el.center.lon}
                : el.bounds ? {lat: (el.bounds.minlat + el.bounds.maxlat) / 2, lon: (el.bounds.minlon + el.bounds.maxlon) / 2}
                : null;
    if(!c || !point || !el.tags) return null;
    // A park made of several pieces lists an outline for each.
    const outlines = el.geometry ? [el.geometry] : (el.members || []).map(m => m.geometry).filter(Boolean);
    const miles = outlines.length ? Math.min(...outlines.map(o => milesToOutline(lat, lon, o))) : haversineMiles(lat, lon, point.lat, point.lon);
    if(miles > radiusMi) return null; // the query box reaches past the radius at its corners
    const hasName = !!(el.tags.name || el.tags['brand']);
    return {
      cat: c, miles,
      kind: c === 'transit' ? transitKind(el.tags) : '',
      lat: point.lat, lon: point.lon,
      name: el.tags.name || el.tags['brand'] || NEARBY_CATEGORIES[c].label,
      hasName,
      website: el.tags.website || el.tags['contact:website'] || null,
      addr: [el.tags['addr:housenumber'], el.tags['addr:street']].filter(Boolean).join(' ') || '',
      raw: el
    };
  }).filter(Boolean);
  // One ferry landing or station is often mapped twice, as a point and as a building.
  return pois.filter((p, i) => p.cat !== 'transit' || !pois.slice(0, i).some(q =>
    q.cat === 'transit' && q.name === p.name && haversineMiles(p.lat, p.lon, q.lat, q.lon) < 0.05));
}

// Fetches only whichever of `cats` haven't already been fetched for the given
// cache key, merges the result into nearbyCurrentPois, and updates the cache.
// This is what lets the initial search stay a small, fast query (just the
// categories checked by default) while still making a newly-toggled-on
// category (Parks, Laundry, Nightlife) show up on demand without ever
// re-fetching a category that's already in hand.
async function ensureNearbyCatsFetched(lat, lon, radiusMi, cats){
  let entry = nearbyPoiCache.get(nearbyCacheKey);
  if(!entry){ entry = {cats: new Set(), pois: []}; nearbyPoiCache.set(nearbyCacheKey, entry); }
  const missing = cats.filter(c => !entry.cats.has(c));
  if(missing.length){
    const newPois = await fetchNearbyPOIs(lat, lon, radiusMi, missing);
    entry.pois = entry.pois.concat(newPois);
    missing.forEach(c => entry.cats.add(c));
  }
  // A newer search may have started while this one was loading.
  if(nearbyPoiCache.get(nearbyCacheKey) === entry) nearbyCurrentPois = entry.pois;
}

// Not every OSM point carries a name (as seen — a grocery marker with nothing
// but its category tag), and even named ones rarely carry a website tag. Rather
// than link to an unverified guess at a Yelp/Google Maps page for a specific
// business, this searches Google for whatever we do know (name if we have one,
// otherwise the category + street address) — always resolves to something
// useful, never a wrong business's page.
function poiLookupUrl(p){
  const q = p.hasName
    ? `${p.name}${p.addr ? ' ' + p.addr : ''} NYC`
    : `${NEARBY_CATEGORIES[p.cat].label} ${p.addr ? 'at ' + p.addr : `near ${p.lat.toFixed(5)},${p.lon.toFixed(5)}`} NYC`;
  return `https://www.google.com/search?q=${encodeURIComponent(q)}`;
}
function poiLearnMoreHtml(p){
  return p.website
    ? `<a href="${esc(p.website)}" target="_blank" rel="noopener">Website ↗</a>`
    : `<a href="${esc(poiLookupUrl(p))}" target="_blank" rel="noopener">🔎 Look up ↗</a>`;
}

function selectedNearbyCats(){
  return Array.from(document.querySelectorAll('.nearby-toggle input:checked'))
    .map(cb => cb.dataset.cat);
}

function buildDivIcon(L, cat, isHome){
  const inner = isHome ? '📍' : NEARBY_CATEGORIES[cat].icon;
  const cls = isHome ? 'nearby-marker cat-home' : `nearby-marker cat-${cat}`;
  return L.divIcon({
    html: `<div class="${cls}"><span>${inner}</span></div>`,
    className: '', // suppress Leaflet's default marker box
    iconSize: isHome ? [32,32] : [28,28],
    iconAnchor: isHome ? [16,32] : [14,28],
    popupAnchor: [0, isHome ? -30 : -26]
  });
}

// The checked categories that have places, each sorted nearest first.
function nearbyByCategory(visible){
  return Object.keys(NEARBY_CATEGORIES).filter(c => visible.has(c))
    .map(c => [c, nearbyCurrentPois.filter(p => p.cat === c).sort((a, b) => a.miles - b.miles)])
    .filter(([, pois]) => pois.length);
}

function renderNearbyMap(){
  if(!nearbyMap || !nearbyCurrentCoords || !nearbyCurrentPois) return;
  const L = window.L;
  const visible = new Set(selectedNearbyCats());

  // Clear existing layer groups then rebuild those that are toggled on. Building
  // a fresh layerGroup per render is cheaper than tracking per-marker visibility.
  Object.values(nearbyLayers).forEach(lg => nearbyMap.removeLayer(lg));
  nearbyLayers = {};

  nearbyByCategory(visible).flatMap(([, pois]) => pois.slice(0, NEARBY_PINS_PER_CAT)).forEach(p => {
    if(!nearbyLayers[p.cat]) nearbyLayers[p.cat] = L.layerGroup().addTo(nearbyMap);
    const gmapsUrl = `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lon}`;
    const displayName = p.hasName ? esc(p.name) : `Unnamed ${esc(NEARBY_CATEGORIES[p.cat].label.toLowerCase().replace(/s$/,''))}`;
    const popupHtml = `
        <strong>${displayName}</strong><br>
        <span style="color:var(--muted);">${esc(p.kind || NEARBY_CATEGORIES[p.cat].label)}${p.addr ? ' · ' + esc(p.addr) : ''}</span><br>
        ${p.miles.toFixed(2)} mi away · <a href="${gmapsUrl}" target="_blank" rel="noopener">Directions ↗</a> · ${poiLearnMoreHtml(p)}
      `;
    L.marker([p.lat, p.lon], {icon: buildDivIcon(L, p.cat, false)})
      .bindPopup(popupHtml)
      .addTo(nearbyLayers[p.cat]);
  });
}

function renderNearbyList(){
  const container = document.getElementById('nearbyList');
  if(!nearbyCurrentPois || !nearbyCurrentCoords){ container.innerHTML = ''; return; }
  const cats = nearbyByCategory(new Set(selectedNearbyCats()));
  if(!cats.length){ container.innerHTML = '<p class="empty">Nothing found within this radius. Try a bigger radius or a different address.</p>'; return; }
  container.innerHTML = `<div class="nearby-list">${cats.map(([c, pois]) => {
      const items = pois.slice(0, 8); // top 8 nearest per category
      const total = pois.length;
      const pinned = Math.min(total, NEARBY_PINS_PER_CAT);
      return `<div class="nl-cat">
        <h4>${NEARBY_CATEGORIES[c].icon} ${esc(NEARBY_CATEGORIES[c].label)}<span class="count">${total} within ${document.getElementById('nearbyRadius').value} mi</span></h4>
        ${items.map(p => {
          const displayName = p.hasName ? esc(p.name) : `Unnamed ${esc(NEARBY_CATEGORIES[p.cat].label.toLowerCase().replace(/s$/,''))}`;
          return `<div class="nl-item"><span>${displayName}${p.kind ? ` (${esc(p.kind)})` : ''} · ${poiLearnMoreHtml(p)}</span><span class="nl-dist">${p.miles.toFixed(2)} mi</span></div>`;
        }).join('')}
        ${total > items.length ? `<div class="nl-item"><span class="muted" style="font-size:0.78rem;">${pinned < total ? `The map shows the nearest ${pinned}` : `+${total - items.length} more on the map`}</span></div>` : ''}
      </div>`;
    }).join('')}</div>`;
}

let nearbySearchSeq = 0; // so a slow search can't overwrite a newer one
async function runNearbySearch(){
  const input = document.getElementById('nearbyInput');
  const raw = input.value.trim();
  if(!raw){ formError(input, 'Paste a listing link or type an address first.'); return; }
  const status = document.getElementById('nearbyStatus');
  const mapEl = document.getElementById('nearbyMap');
  const listEl = document.getElementById('nearbyList');
  status.innerHTML = '<span class="loading"><span class="spinner"></span> Loading map & finding places nearby…</span>';
  listEl.innerHTML = '';
  const seq = ++nearbySearchSeq;

  try{
    // If the user pasted a StreetEasy/OpenIgloo URL, try to reconstruct a
    // human-readable address string from the parsed components before geocoding.
    const parsed = parseInput(raw);
    let addressForGeocoder;
    if(parsed.houseNumber && parsed.street){
      addressForGeocoder = `${parsed.houseNumber} ${parsed.street}, ${BORO_NAMES[parsed.borough] || 'New York'}, NY`;
    } else {
      // treat as a raw address string, but append NYC if the user forgot
      addressForGeocoder = /new york|nyc|manhattan|brooklyn|queens|bronx|staten/i.test(raw) ? raw : `${raw}, New York, NY`;
    }
    // Nominatim geocodes buildings/streets, not individual units — it doesn't
    // ignore a unit suffix and geocode the building anyway, it just returns
    // zero results outright (verified live: "123 West 45th Street" finds a
    // match, "123 West 45th Street Apt 4B" finds nothing). Since typing an
    // apartment number is completely natural — it's the address on the lease
    // — strip it before geocoding rather than let the whole search fail on
    // exactly the input someone touring a specific unit is most likely to type.
    addressForGeocoder = stripUnitSuffix(addressForGeocoder);

    const [_, hit] = await Promise.all([loadLeaflet(), geocodeAddress(addressForGeocoder)]);
    if(seq !== nearbySearchSeq) return;
    nearbyCurrentCoords = {lat: hit.lat, lon: hit.lon};

    // Initialize (or recenter) the map. Keeping one map instance across searches
    // avoids Leaflet's "Map container is already initialized" error.
    const L = window.L;
    if(!nearbyMap){
      nearbyMap = L.map('nearbyMap').setView([hit.lat, hit.lon], 15);
      addBaseMap(L, nearbyMap);
    } else {
      nearbyMap.setView([hit.lat, hit.lon], 15);
    }
    mapEl.classList.add('ready');
    // Leaflet needs an invalidateSize() after a container becomes visible
    // (going from display:none to display:block), otherwise the tiles render
    // as a broken grey grid until the user resizes the window.
    setTimeout(() => nearbyMap.invalidateSize(), 50);

    // Home marker
    if(nearbyHomeMarker) nearbyMap.removeLayer(nearbyHomeMarker);
    nearbyHomeMarker = L.marker([hit.lat, hit.lon], {icon: buildDivIcon(L, 'home', true), zIndexOffset: 1000})
      .bindPopup(`<strong>${esc(hit.displayName.split(',').slice(0,2).join(','))}</strong>`)
      .addTo(nearbyMap);

    // POI fetch — only for whichever categories are actually checked right now,
    // not all 7. A single Overpass query covering everything at once was the
    // most likely reason searches in dense areas (lower Manhattan, UES) were
    // timing out: doubling the category count (adding Laundry/Nightlife) made
    // an already-heavy combined query heavier still. Cached per rounded-
    // coordinate+radius+category so re-searching the same spot, or toggling a
    // category back on after it was already fetched once, never re-hits
    // Overpass for data we already have.
    const radius = Number(document.getElementById('nearbyRadius').value) || 0.5;
    nearbyCacheKey = `${hit.lat.toFixed(4)},${hit.lon.toFixed(4)},${radius}`;
    await ensureNearbyCatsFetched(hit.lat, hit.lon, radius, selectedNearbyCats());
    if(seq !== nearbySearchSeq) return;
    renderNearbyMap();
    renderNearbyList();
    status.innerHTML = `<span style="color:var(--muted);">Centered on <strong>${esc(hit.displayName.split(',').slice(0,3).join(','))}</strong> · showing places within ${radius} mi.</span>`;
  }catch(e){
    if(seq !== nearbySearchSeq) return;
    console.error(e);
    status.innerHTML = `<span class="err">⚠ ${esc((e.message || 'Something went wrong').replace(/\.?$/, '.'))}${e.mapBusy ? '' : ' Try a more specific address, such as 123 West 45th Street, Manhattan.'}</span>`;
  }
}

document.getElementById('nearbyGoBtn').addEventListener('click', runNearbySearch);
document.getElementById('nearbyInput').addEventListener('keydown', e => {
  if(e.key === 'Enter') runNearbySearch();
});
document.getElementById('nearbyClearBtn').addEventListener('click', () => {
  nearbySearchSeq++;
  document.getElementById('nearbyInput').value = '';
  document.getElementById('nearbyStatus').innerHTML = '';
  document.getElementById('nearbyList').innerHTML = '';
  document.getElementById('nearbyMap').classList.remove('ready');
  if(nearbyMap){
    Object.values(nearbyLayers).forEach(lg => nearbyMap.removeLayer(lg));
    nearbyLayers = {};
    if(nearbyHomeMarker){ nearbyMap.removeLayer(nearbyHomeMarker); nearbyHomeMarker = null; }
  }
  nearbyCurrentCoords = null;
  nearbyCurrentPois = null;
  nearbyCacheKey = null;
});
// Category toggles: a category already fetched just re-renders from the cache;
// a newly-checked category not yet fetched (e.g. turning on Parks/Laundry/
// Nightlife, which start unchecked) fetches only that category on demand.
document.querySelectorAll('.nearby-toggle input').forEach(cb => {
  cb.addEventListener('change', async () => {
    if(!nearbyCurrentCoords || !nearbyCacheKey) return; // no search run yet
    if(cb.checked){
      const radius = Number(document.getElementById('nearbyRadius').value) || 0.5;
      const status = document.getElementById('nearbyStatus');
      const prevStatus = status.innerHTML;
      const entry = nearbyPoiCache.get(nearbyCacheKey);
      const alreadyFetched = entry && entry.cats.has(cb.dataset.cat);
      if(!alreadyFetched){
        status.innerHTML = `<span class="loading"><span class="spinner"></span> Loading ${esc(NEARBY_CATEGORIES[cb.dataset.cat].label)}…</span>`;
        try{
          await ensureNearbyCatsFetched(nearbyCurrentCoords.lat, nearbyCurrentCoords.lon, radius, [cb.dataset.cat]);
        }catch(e){
          status.innerHTML = `<span class="err">⚠ ${esc(e.message || 'Failed to load that category.')}</span>`;
          cb.checked = false; // toggle back off — nothing to show for it
          return;
        }
        status.innerHTML = prevStatus;
      }
    }
    renderNearbyMap();
    renderNearbyList();
  });
});
document.getElementById('nearbyRadius').addEventListener('change', () => {
  // Radius change needs a refetch since it defines Overpass's bounding box.
  if(nearbyCurrentCoords) runNearbySearch();
});
