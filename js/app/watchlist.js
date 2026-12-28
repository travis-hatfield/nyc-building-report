// Watchlist: saved addresses, Scout tab hooks, silent rechecks and listing details.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Watchlist: save/compare candidate addresses across visits ----------
const WATCHLIST_KEY = 'nycAptWatchlist';
const watchlistContainer = document.getElementById('watchlistContainer');

function loadWatchlist(){
  try{ return JSON.parse(localStorage.getItem(WATCHLIST_KEY)) || []; }
  catch(e){ return []; }
}
function persistWatchlist(list){
  localStorage.setItem(WATCHLIST_KEY, JSON.stringify(list));
  const n = list.length;
  document.getElementById('watchlistCount').textContent = n ? `(${n})` : '';
  if(fbUser) pushToCloud(); // pushToCloud lives in accounts.js, which loads later; safe,
                            // since fbUser is only set after sign-in, long after every
                            // app script has run.
  if(typeof syncAlertBuildings === 'function') syncAlertBuildings(); // alerts.js, loads later
}
function watchlistId(houseNumber, street, borough){
  return `${borough}|${houseNumber}|${streetTokens(street).join(' ')}`;
}
function addToWatchlist(search){
  const rowsOf = key => (search.resultsByKey[key] && search.resultsByKey[key].rows) || [];
  const id = watchlistId(search.houseNumber, search.street, search.borough);
  const latestBedbug = rowsOf('bedbugs')[0];
  const existing = loadWatchlist().find(x => x.id === id);
  const coords = getBuildingCoords(search.resultsByKey) || (existing && existing.lat != null ? {lat: existing.lat, lon: existing.lon} : null);
  // A dataset that didn't load is unknown, not zero: keep the last known value, else null.
  const known = (key, field, value) => search.resultsByKey[key] ? value : (existing?.[field] ?? null);
  const graded = isFullGrade(search.gradeInfo) ? search.gradeInfo : existing;
  const record = {
    id, houseNumber: search.houseNumber, street: search.street, borough: search.borough,
    grade: graded?.grade ?? null, score: graded?.score ?? null,
    openViolations: known('violations', 'openViolations', rowsOf('violations').filter(r => r.violationstatus === 'Open').length),
    complaints: known('hpdComplaints', 'complaints', complaintsLastYear(rowsOf('hpdComplaints'))),
    evictions: known('evictions', 'evictions', rowsOf('evictions').length),
    bedbugs: known('bedbugs', 'bedbugs', !!(latestBedbug && Number(latestBedbug.infested_dwelling_unit_count) > 0)),
    rent: existing ? existing.rent : null, // preserve any rent the user already typed in, across a recheck
    listingUrl: existing ? existing.listingUrl : null,
    scraped: existing ? existing.scraped : null, // cached /api/scrape-listing result for listingUrl, or null
    lat: coords ? coords.lat : null, lon: coords ? coords.lon : null, // for commute times
    savedAt: new Date().toISOString()
  };
  const list = loadWatchlist();
  const existingIdx = list.findIndex(x => x.id === id);
  if(existingIdx === -1) list.unshift(record); else list[existingIdx] = record;
  persistWatchlist(list);
}
// HPD complaints received in the last 12 months, counted once per complaint id.
function complaintsLastYear(rows){
  const since = Date.now() - 365 * 86400000;
  const ids = new Set();
  rows.forEach(r => { const t = new Date(r.received_date).getTime(); if(t >= since) ids.add(r.complaint_id || r.problem_id || ids.size); });
  return ids.size;
}
// ---------- Hooks for the Scout tab (js/scout.js) ----------
// Card summaries use exact street spellings: the wildcard search takes 12s or more on
// HPD complaints, too slow to run for a list of listings.
async function buildingSummary(house, street){
  const forms = streetForms(streetTokens(street)).map(f => `'${soql(f)}'`).join(',');
  const h = soql(house.toUpperCase());
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const [violations, complaints] = await Promise.all([
    socrataGet('wvxf-dwi5', new URLSearchParams({
      '$select':'class,count(*) as n', '$group':'class',
      '$where':`housenumber='${h}' AND streetname in(${forms}) AND boro='MANHATTAN' AND violationstatus='Open'`})),
    socrataGet('ygpa-z7cr', new URLSearchParams({
      '$select':'count(distinct complaint_id) as n',
      '$where':`house_number='${h}' AND street_name in(${forms}) AND borough='MANHATTAN' AND received_date>'${since}T00:00:00'`}))
  ]);
  return {
    open: violations.rows.reduce((sum, r) => sum + Number(r.n), 0),
    classC: violations.rows.filter(r => r.class === 'C').reduce((sum, r) => sum + Number(r.n), 0),
    complaints: Number((complaints.rows[0] || {}).n || 0)
  };
}
function isSaved(house, street){
  const id = watchlistId(house, street, 'MANHATTAN');
  return loadWatchlist().some(x => x.id === id);
}
// The Watchlist is per building, so an existing entry is never overwritten.
async function saveFromScout({house, street, price, link}){
  if(isSaved(house, street)) return true;
  const id = watchlistId(house, street, 'MANHATTAN');
  const snap = await silentRecheckOne({houseNumber: house, street, borough: 'MANHATTAN'});
  if(!snap) return false;
  if(isSaved(house, street)) return true;
  persistWatchlist([{
    id, houseNumber: house, street, borough: 'MANHATTAN',
    grade: null, score: null, // filled in when the full report is run and saved
    ...snap, rent: price || null, listingUrl: link || null, scraped: null,
    savedAt: new Date().toISOString()
  }, ...loadWatchlist()]);
  return true;
}
// Coordinates of a Scout listing, kept on this device so each building is looked up once.
// GeoSearch answers with its nearest guess, so a different house number counts as not found.
const SCOUT_GEO_KEY = 'nycAptScoutGeo';
const SCOUT_GEO_MAX = 600;
async function locateBuilding(house, street){
  const id = watchlistId(house, street, 'MANHATTAN');
  const load = () => { try{ return JSON.parse(localStorage.getItem(SCOUT_GEO_KEY)) || {}; }catch(_){ return {}; } };
  const known = load()[id];
  if(known) return {lat: known[0], lon: known[1]};
  const hit = await geocodeAddress(`${house} ${street}, Manhattan, New York, NY`, {fallback: false});
  if(String(hit.houseNumber || '').toUpperCase() !== String(house).toUpperCase()) throw new Error('Address not found');
  const entries = [...Object.entries(load()), [id, [hit.lat, hit.lon]]].slice(-SCOUT_GEO_MAX);
  try{ localStorage.setItem(SCOUT_GEO_KEY, JSON.stringify(Object.fromEntries(entries))); }catch(_){ /* storage full: look it up again next time */ }
  return {lat: hit.lat, lon: hit.lon};
}
// The commute to the saved anchor: null when none is saved.
async function commuteFromBuilding(coords){
  const est = await commuteEstimateFor(coords);
  return est && {minutes: est.minutes, html: commuteSummaryHtml(est), url: commuteDirectionsUrl(coords, loadCommuteAnchor())};
}
async function newMap(el){
  const L = await loadLeaflet();
  const map = L.map(el, {scrollWheelZoom: false});
  addBaseMap(L, map);
  return {L, map};
}
window.__nyc = {buildingSummary, isSaved, saveFromScout, locateBuilding, commuteFromBuilding, newMap,
  commuteAnchor: () => { const a = loadCommuteAnchor(); return a ? {lat: a.lat, lon: a.lon, label: commuteAnchorLabel(a)} : null; }};

const NOT_LOADED = '<span class="muted">Not loaded</span>';

function removeFromWatchlist(id){
  recordDeletion('watchlist', id);
  persistWatchlist(loadWatchlist().filter(x => x.id !== id));
  renderWatchlistPanel();
}

// ---------- Silent recheck for saved Watchlist entries ----------
// When the user opens the Watchlist tab, quietly re-fetch the three core
// datasets (violations, evictions, bedbugs) for any building that hasn't
// been checked in 6 hours. If the fresh numbers differ from what was
// saved, stash the prior snapshot alongside so the row can show a delta
// badge ("+2 new violations", "grade dropped from B to C"). This is the
// real answer to "did anything change on the buildings I care about" —
// no server push needed, just re-run the query the next time they look.
//
// Fully silent: failures don't block or notify, and there's no spinner
// per row (the row still shows its last-known value while the recheck
// runs in the background).
const WATCHLIST_RECHECK_TTL_MS = 6 * 60 * 60 * 1000; // 6h
let _recheckInFlight = false;
async function silentRecheckOne(item){
  const ctx = {houseNumber: item.houseNumber, streetTokens: streetTokens(item.street), borough: item.borough};
  const dsFor = k => DATASETS.find(d => d.key === k);
  const safe = (k) => fetchDataset(dsFor(k), ctx).then(r => r.rows).catch(() => null);
  const [vRows, eRows, bRows] = await Promise.all([safe('violations'), safe('evictions'), safe('bedbugs')]);
  // If any of the three failed, don't stomp the saved snapshot with a
  // half-computed one — treat the whole recheck as a no-op.
  if(vRows === null || eRows === null || bRows === null) return null;
  const openViolations = vRows.filter(r => r.violationstatus === 'Open').length;
  const evictions = eRows.length;
  const latestBedbug = bRows[0];
  const bedbugs = !!(latestBedbug && Number(latestBedbug.infested_dwelling_unit_count) > 0);
  return {openViolations, evictions, bedbugs};
}
async function autoRecheckWatchlist(){
  if(_recheckInFlight) return;
  _recheckInFlight = true;
  try{
    const list = loadWatchlist();
    const now = Date.now();
    const stale = list.filter(item => {
      if(item.openViolations == null || item.evictions == null || item.bedbugs == null) return true; // never loaded
      const t = new Date(item.checkedAt || item.savedAt).getTime();
      return isNaN(t) || (now - t) > WATCHLIST_RECHECK_TTL_MS;
    });
    if(!stale.length) return;
    let anyChanged = false;
    // Sequential (not Promise.all) so we don't hammer Socrata with 5+
    // parallel queries per dataset if the user has many saved buildings.
    for(const item of stale){
      const snap = await silentRecheckOne(item);
      if(!snap) continue;
      const fresh = loadWatchlist(); // re-read, another tab may have written
      const idx = fresh.findIndex(x => x.id === item.id);
      if(idx === -1) continue;
      const prev = fresh[idx];
      const changed = snap.openViolations !== prev.openViolations
                   || snap.evictions      !== prev.evictions
                   || snap.bedbugs        !== prev.bedbugs;
      fresh[idx] = {
        ...prev,
        openViolations: snap.openViolations,
        evictions: snap.evictions,
        bedbugs: snap.bedbugs,
        // Snapshot BEFORE the change, so the row can render a delta badge.
        // Once acknowledged (row clicked or removed), it's cleared.
        prevSnapshot: changed ? {
          openViolations: prev.openViolations,
          evictions: prev.evictions,
          bedbugs: prev.bedbugs,
          asOf: prev.checkedAt || prev.savedAt
        } : prev.prevSnapshot || null,
        checkedAt: new Date().toISOString()
      };
      persistWatchlist(fresh);
      if(changed) anyChanged = true;
    }
    // Re-render only if the user is still looking at the Watchlist. If they
    // navigated away, the fresh values are stored and will show next time.
    if(anyChanged && document.getElementById('tab-watchlist')?.classList.contains('active')){
      renderWatchlistPanel();
    }
  } finally { _recheckInFlight = false; }
}
function clearWatchlistDelta(id){
  // Called when the user clicks the delta badge — they've seen the change,
  // stop showing it. The current values stay; only the "prev" snapshot goes.
  const list = loadWatchlist();
  const idx = list.findIndex(x => x.id === id);
  if(idx === -1 || !list[idx].prevSnapshot) return;
  list[idx] = {...list[idx], prevSnapshot: null};
  persistWatchlist(list);
  renderWatchlistPanel();
}
function updateWatchlistRent(id, rentValue){
  const list = loadWatchlist();
  const item = list.find(x => x.id === id);
  if(!item) return;
  const n = Number(rentValue);
  item.rent = (rentValue === '' || isNaN(n) || n < 0) ? null : n;
  persistWatchlist(list); // silent — no re-render, so the input keeps focus while typing
}

// ---------- Best-effort listing detail extraction (Watchlist "Listing" column) ----------
// Backed by the api/scrape-listing serverless function — see that file for the full
// explanation of what it does and why it has to run server-side. Reliability varies a
// LOT by site: verified directly before shipping this — StreetEasy, Zillow,
// Apartments.com, and RentHop all returned either a 403 or a JS-challenge shell with
// no usable data even with a realistic browser User-Agent, while OpenIgloo's pages
// came back with real content. This is NOT a bug when a major site fails — it's
// exactly the outcome flagged before building this, and the UI says so rather than
// implying every site works equally well.
function setWatchlistListingUrl(id, url){
  const list = loadWatchlist();
  const item = list.find(x => x.id === id);
  if(!item) return;
  const trimmed = (url || '').trim();
  item.listingUrl = trimmed || null;
  item.scraped = null; // new URL invalidates whatever was cached for the old one
  persistWatchlist(list);
  renderWatchlistPanel();
  if(trimmed) fetchListingDetails(id);
}
async function fetchListingDetails(id){
  const list = loadWatchlist();
  const item = list.find(x => x.id === id);
  if(!item || !item.listingUrl) return;
  item.scraped = {loading: true};
  persistWatchlist(list);
  renderWatchlistPanel();
  try{
    const res = await fetch(`/api/scrape-listing?url=${encodeURIComponent(item.listingUrl)}`);
    const data = await res.json();
    const fresh = loadWatchlist();
    const freshItem = fresh.find(x => x.id === id);
    if(!freshItem || freshItem.listingUrl !== item.listingUrl) return; // URL changed again while this was in flight
    freshItem.scraped = data.ok
      ? {ok:true, title:data.title, image:data.image, price:data.price, beds:data.beds, sqft:data.sqft, source:data.source, fetchedAt:data.fetchedAt}
      : {ok:false, error: data.error || 'Could not extract details from this listing.'};
    // Auto-fill Monthly Rent from the extracted price, but only if the user
    // hasn't already typed one in — a scraped number shouldn't silently
    // overwrite a rent they entered on purpose (e.g. a negotiated figure).
    if(data.ok && data.price && freshItem.rent == null){
      const n = Number(String(data.price).replace(/[^0-9.]/g, ''));
      if(!isNaN(n) && n > 0) freshItem.rent = n;
    }
    persistWatchlist(fresh);
    renderWatchlistPanel();
  }catch(e){
    const fresh = loadWatchlist();
    const freshItem = fresh.find(x => x.id === id);
    if(freshItem && freshItem.listingUrl === item.listingUrl){
      freshItem.scraped = {ok:false, error: 'Network error reaching the extraction service.'};
      persistWatchlist(fresh);
      renderWatchlistPanel();
    }
  }
}
// Comparison table so candidates can be judged side by side rather than scrolling
// through separate cards. Monthly rent is the one field with no public source —
// it's typed in here purely for the user's own comparison.
function renderWatchlistPanel(){
  const list = loadWatchlist();
  if(!list.length){
    watchlistContainer.innerHTML = `<div class="card"><p class="empty">No saved addresses yet. Search an address in "Check an Address" and click "⭐ Save to Watchlist" to start comparing candidates.</p></div>`;
    return;
  }
  // Best-in-column detection — only meaningful with 2+ saved buildings.
  // A "best" is the objectively better value on each dimension: highest
  // score, fewest open violations, fewest evictions, no bedbugs, cheapest
  // rent. Ties count (all tied entries win the badge), and we skip the
  // badge entirely on 1-item lists (there's no comparison to make).
  const rentValues  = list.map(i => i.rent).filter(r => r != null && r > 0);
  const cheapestRent = rentValues.length ? Math.min(...rentValues) : null;
  const bestScore    = list.length > 1 ? Math.max(...list.map(i => i.score ?? -1)) : null;
  const fewestViol   = list.length > 1 ? Math.min(...list.map(i => i.openViolations ?? Infinity)) : null;
  const fewestEvict  = list.length > 1 ? Math.min(...list.map(i => i.evictions ?? Infinity)) : null;
  const winnerBadge  = ' <span class="cmp-best" title="Best in this column across your Watchlist">★ best</span>';

  // Delta badge helper: renders "+N since [date]" next to a value that
  // grew from a prior recheck snapshot. Clicking it dismisses the badge
  // (via the delegated .cmp-delta click handler below).
  const deltaBadge = (item, field, curr, wasHigher) => {
    const prev = item.prevSnapshot && item.prevSnapshot[field];
    if(prev == null || curr == null) return '';
    const asOf = item.prevSnapshot.asOf ? fmtDate(item.prevSnapshot.asOf) : '';
    if(field === 'bedbugs'){
      if(curr && !prev) return ` <span class="cmp-delta bad" role="button" tabindex="0" data-id="${esc(item.id)}" title="New bedbug filing since ${esc(asOf)} — click to dismiss" aria-label="New bedbug filing since ${esc(asOf)}. Dismiss">🆕 new</span>`;
      return '';
    }
    const diff = curr - prev;
    if(diff === 0) return '';
    const tone = wasHigher(diff) ? 'bad' : 'good';
    const sign = diff > 0 ? '+' : '';
    return ` <span class="cmp-delta ${tone}" role="button" tabindex="0" data-id="${esc(item.id)}" title="Changed by ${sign}${diff} since ${esc(asOf)} — click to dismiss" aria-label="Changed by ${sign}${diff} since ${esc(asOf)}. Dismiss">${sign}${diff}</span>`;
  };

  const anchor = loadCommuteAnchor();
  const rows = list.map((item, idx) => `
      <tr>
        <td class="cmp-addr">${list.length > 1 ? `<span class="wc-dot cmp-num" style="background:${COMPARE_COLORS[idx % COMPARE_COLORS.length]};color:${COMPARE_COLORS[idx % COMPARE_COLORS.length] === '#fccc0a' ? '#000' : '#fff'}">${idx + 1}</span> ` : ''}${esc(item.houseNumber)} ${esc(item.street)}, ${esc(BORO_NAMES[item.borough]||item.borough)}</td>
        <td>${item.grade ? `<span class="grade-badge grade-${item.grade}"><span class="letter">${item.grade}</span></span> ${item.score}/100${bestScore != null && item.score === bestScore ? winnerBadge : ''}` : '<span class="muted">Not graded yet</span>'}</td>
        <td class="${item.openViolations>0?'status-open':'status-closed'}">${item.openViolations ?? NOT_LOADED}${deltaBadge(item, 'openViolations', item.openViolations, d => d>0)}${fewestViol != null && item.openViolations === fewestViol ? winnerBadge : ''}</td>
        <td class="${item.evictions>0?'status-open':'status-closed'}">${item.evictions ?? NOT_LOADED}${deltaBadge(item, 'evictions', item.evictions, d => d>0)}${fewestEvict != null && item.evictions === fewestEvict ? winnerBadge : ''}</td>
        <td>${item.bedbugs == null ? NOT_LOADED : item.bedbugs ? '🐛 Yes' : `✅ No${list.length > 1 ? winnerBadge : ''}`}${deltaBadge(item, 'bedbugs', item.bedbugs, d => true)}</td>
        <td>
          <input type="number" class="cmp-rent" data-id="${esc(item.id)}" min="0" placeholder="$/mo" value="${item.rent != null ? item.rent : ''}">
          ${item.rent != null && item.rent === cheapestRent && rentValues.length > 1 ? winnerBadge : ''}
        </td>
        <td class="cmp-commute" data-id="${esc(item.id)}">${anchor ? '<span class="muted">…</span>' : '<span class="muted">Set in Renter Tools</span>'}</td>
        <td class="cmp-listing">${renderCmpListingCell(item)}</td>
        <td class="muted">${fmtDate(item.savedAt)}</td>
        <td class="cmp-actions">
          <button type="button" class="secondary recheck-btn" data-id="${esc(item.id)}" title="Recheck this address" aria-label="Recheck ${esc(item.houseNumber)} ${esc(item.street)}">🔄</button>
          <button type="button" class="secondary remove-btn" data-id="${esc(item.id)}" title="Remove" aria-label="Remove ${esc(item.houseNumber)} ${esc(item.street)} from Watchlist">🗑️</button>
        </td>
      </tr>`).join('');

  watchlistContainer.innerHTML = `<div class="card full">
      ${cardHead('⭐', 4, `<div class="section-title"><h2>My Watchlist</h2><span class="badge">${list.length} saved</span></div>`)}
      <p class="hint">Compare candidates side by side. Add a monthly rent per address to compare cost too — it's just for your own reference, not pulled from any listing.</p>
      <p class="hint">Paste a listing URL in the "Listing" column to pull its photo/price/beds automatically where the site allows it — Monthly Rent auto-fills from the extracted price too (only if you haven't already typed one in). This is genuinely best-effort: verified directly against each site — OpenIgloo tends to return real data, but StreetEasy, Zillow, Apartments.com, and RentHop actively block automated requests (some return a "not found" page, others a blank shell with nothing to extract), so "couldn't extract" on those is the expected, common outcome, not a bug. Never guaranteed accurate — always confirm on the actual listing page.</p>
      <div id="wlCompare">${renderCompareGrid(list, {})}</div>
      <div id="wlMap" class="wl-map" hidden aria-label="Map of saved buildings"></div>
      <div class="cmp-table-wrap">
        <table class="cmp-table">
          <thead><tr><th>Address</th><th>Grade</th><th>Open violations</th><th>Evictions</th><th>Bedbugs</th><th>Monthly rent</th><th>Commute</th><th>Listing</th><th>Saved</th><th></th></tr></thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    </div>`;
  if(anchor) fillWatchlistCommutes();
  renderWatchlistMap({});
}

// ---------- Map of saved buildings, pins in the same colors as the compare charts ----------
let wlMapInstance = null;
async function renderWatchlistMap(minutesById){
  const el = document.getElementById('wlMap');
  if(!el) return;
  const list = loadWatchlist();
  const pts = list.map((item, idx) => ({item, idx})).filter(p => p.item.lat != null && p.item.lon != null);
  const anchor = loadCommuteAnchor();
  if(!pts.length){ el.hidden = true; return; }
  let L;
  try{ L = await loadLeaflet(); }catch(_){ el.hidden = true; return; }
  if(!el.isConnected) return; // the panel was redrawn while Leaflet loaded
  el.hidden = false;
  if(wlMapInstance){ wlMapInstance.remove(); wlMapInstance = null; }
  wlMapInstance = L.map(el, {scrollWheelZoom: false});
  addBaseMap(L, wlMapInstance);
  const bounds = [];
  pts.forEach(({item, idx}) => {
    const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
    const dark = color === '#fccc0a';
    const mins = minutesById[item.id];
    L.marker([item.lat, item.lon], {
      title: `${item.houseNumber} ${item.street}`,
      icon: L.divIcon({className: 'wl-pin', iconSize: [30, 30], iconAnchor: [15, 15],
        html: `<span style="background:${color};color:${dark ? '#000' : '#fff'}">${idx + 1}</span>`})
    }).bindPopup(`<b>${esc(item.houseNumber)} ${esc(item.street)}</b><br>` +
      `${item.grade ? `Grade ${esc(item.grade)} · ` : ''}${item.openViolations ?? '?'} open violations` +
      `${item.rent ? ` · $${Math.round(item.rent).toLocaleString('en-US')}/mo` : ''}${mins ? ` · ~${mins} min commute` : ''}`).addTo(wlMapInstance);
    bounds.push([item.lat, item.lon]);
  });
  if(anchor){
    L.marker([anchor.lat, anchor.lon], {
      title: 'Commute anchor', zIndexOffset: 1000,
      icon: L.divIcon({className: 'bm-home', html: '<span>★</span>', iconSize: [26, 26], iconAnchor: [13, 13]})
    }).bindPopup(`<b>Commute anchor</b><br>${esc(commuteAnchorLabel(anchor))}`).addTo(wlMapInstance);
    bounds.push([anchor.lat, anchor.lon]);
  }
  if(bounds.length === 1) wlMapInstance.setView(bounds[0], 15);
  else wlMapInstance.fitBounds(bounds, {padding: [30, 30], maxZoom: 16});
}

// ---------- Commute column: estimated transit minutes to the saved commute anchor ----------
// Entries saved before coordinates were stored (or from the Scout tab) get geocoded
// once, one at a time, and the result is kept on the entry.
let _commuteFillRun = 0;
async function fillWatchlistCommutes(){
  const run = ++_commuteFillRun;
  const anchor = loadCommuteAnchor();
  if(!anchor) return;
  const stations = await loadSubwayStations().catch(() => []);
  const minutesById = {};
  for(const item of loadWatchlist()){
    if(run !== _commuteFillRun) return; // a newer render took over
    let coords = item.lat != null ? {lat: item.lat, lon: item.lon} : null;
    if(!coords){
      try{
        const hit = await geocodeAddress(`${item.houseNumber} ${item.street}, ${BORO_NAMES[item.borough] || item.borough}, NY`);
        coords = {lat: hit.lat, lon: hit.lon};
        const fresh = loadWatchlist();
        const f = fresh.find(x => x.id === item.id);
        if(f){ f.lat = coords.lat; f.lon = coords.lon; persistWatchlist(fresh); }
      }catch(_){ /* leave the cell as unknown */ }
    }
    const cell = watchlistContainer.querySelector(`.cmp-commute[data-id="${CSS.escape(item.id)}"]`);
    if(!cell) continue;
    if(!coords){ cell.innerHTML = '<span class="muted">Unknown</span>'; continue; }
    const est = estimateCommute(coords, anchor, stations);
    cell.dataset.minutes = est.minutes;
    minutesById[item.id] = est.minutes;
    cell.innerHTML = `<a href="${esc(commuteDirectionsUrl(coords, anchor))}" target="_blank" rel="noopener" title="Estimate to ${esc(commuteAnchorLabel(anchor))}. Opens Google Maps.">${commuteSummaryHtml(est)}</a>`;
  }
  const slot = document.getElementById('wlCompare');
  if(slot && run === _commuteFillRun){
    slot.innerHTML = renderCompareGrid(loadWatchlist(), minutesById);
    renderWatchlistMap(minutesById); // geocoding above may have added coordinates
  }
}

// ---------- Compare at a glance: one small bar chart per measure ----------
// Each saved building keeps one subway-line color across every chart, so you can
// follow a building by color. Shorter bars are better, except the building score.
const COMPARE_COLORS = ['#0039a6', '#ee352e', '#00933c', '#ff6319', '#b933ad', '#fccc0a', '#00add0', '#996633'];
function renderCompareGrid(list, commuteById){
  if(list.length < 2) return '';
  const anchor = loadCommuteAnchor();
  const short = i => `${i.houseNumber} ${i.street}`.replace(/\b(Street|Avenue|Place|Road|Boulevard)\b/gi, m => ({street:'St',avenue:'Ave',place:'Pl',road:'Rd',boulevard:'Blvd'})[m.toLowerCase()]);
  const measures = [
    {label:'Building score (higher is better)', value: i => i.score, fmt: n => `${n}/100`, higher: true, missing:'Run the full report and save again to grade'},
    {label:'Open violations', value: i => i.openViolations, fmt: n => n},
    {label:'HPD complaints, last 12 months', value: i => i.complaints, fmt: n => n, missing:'Run the report and save again to count'},
    {label:'Monthly rent', value: i => i.rent > 0 ? i.rent : null, fmt: n => '$' + Math.round(n).toLocaleString('en-US'), missing:'Type a rent in the table'},
    {label:'Commute', value: i => commuteById[i.id], fmt: n => `${n} min`,
      missing: anchor ? 'Estimating…' : 'Save a commute anchor in Renter Tools'},
    {label:'Evictions on record', value: i => i.evictions, fmt: n => n}
  ];
  const charts = measures.map(m => {
    const vals = list.map(m.value);
    const known = vals.filter(v => v != null && !isNaN(v));
    const max = Math.max(1, ...known);
    const best = known.length > 1 ? (m.higher ? Math.max(...known) : Math.min(...known)) : null;
    const rows = list.map((item, idx) => {
      const v = vals[idx];
      const color = COMPARE_COLORS[idx % COMPARE_COLORS.length];
      const has = v != null && !isNaN(v);
      return `<div class="wc-row">
          <span class="wc-dot" style="background:${color};color:${color === '#fccc0a' ? '#000' : '#fff'}">${idx + 1}</span>
          <span class="wc-name" title="${esc(item.houseNumber + ' ' + item.street)}">${esc(short(item))}</span>
          <span class="wc-track">${has && v > 0 ? `<span class="wc-bar" style="width:${Math.max(2, v / max * 100).toFixed(1)}%;background:${color}"></span>` : ''}</span>
          <span class="wc-val">${has ? esc(String(m.fmt(v))) + (v === best ? ` <span class="wc-best" title="${m.higher ? 'Highest' : 'Lowest'} of your saved buildings">★</span>` : '') : '<span class="muted">–</span>'}</span>
        </div>`;
    }).join('');
    const note = known.length < list.length && m.missing ? `<p class="wc-note">${esc(m.missing)}</p>` : '';
    return `<div class="wc-chart"><h3>${esc(m.label)}</h3>${rows}${note}</div>`;
  }).join('');
  return `<div class="wc-grid" aria-label="Compare saved buildings">${charts}</div>`;
}

function renderCmpListingCell(item){
  if(!item.listingUrl){
    return `<button type="button" class="secondary add-listing-btn" data-id="${esc(item.id)}" style="font-size:0.78rem; padding:5px 10px;">+ Add link</button>`;
  }
  const s = item.scraped;
  const removeBtn = `<button type="button" class="secondary remove-listing-btn" data-id="${esc(item.id)}" title="Remove listing link" aria-label="Remove listing link" style="padding:3px 7px; font-size:0.72rem;">✕</button>`;
  if(!s){ // saved from the Scout tab: StreetEasy blocks scraping, so just link to it
    return `<a href="${esc(item.listingUrl)}" target="_blank" rel="noopener">View listing ↗</a> ${removeBtn}`;
  }
  if(s.loading){
    return `<span class="loading" style="padding:0;"><span class="spinner"></span></span> ${removeBtn}`;
  }
  if(!s.ok){
    return `<span class="cmp-listing-fail" title="${esc(s.error||'')}">⚠ Couldn't extract</span>
        <div style="margin-top:4px; display:flex; gap:4px;">
          <a href="${esc(item.listingUrl)}" target="_blank" rel="noopener" class="secondary" style="font-size:0.72rem; padding:3px 7px; border-radius:8px; border:1px solid var(--border); text-decoration:none;">View ↗</a>
          ${removeBtn}
        </div>`;
  }
  const details = [s.price, s.beds != null ? `${s.beds} BR` : null, s.sqft != null ? `${s.sqft} ft²` : null].filter(Boolean).join(' · ');
  return `
      <div class="cmp-listing-card">
        ${s.image ? `<img src="${esc(s.image)}" alt="" loading="lazy">` : ''}
        <div class="cmp-listing-info">
          ${details ? `<div class="cmp-listing-price">${esc(details)}</div>` : ''}
          <a href="${esc(item.listingUrl)}" target="_blank" rel="noopener">View listing ↗</a>
        </div>
      </div>
      ${removeBtn}`;
}
// Delta badges are spans styled as chips; Enter or Space dismisses them like a click.
watchlistContainer.addEventListener('keydown', e => {
  if((e.key === 'Enter' || e.key === ' ') && e.target.matches('.cmp-delta[role="button"]')){
    e.preventDefault();
    e.target.click();
  }
});
watchlistContainer.addEventListener('click', e => {
  const delta = e.target.closest('.cmp-delta');
  if(delta){ clearWatchlistDelta(delta.dataset.id); return; }
  const removeBtn = e.target.closest('.remove-btn');
  if(removeBtn){ removeFromWatchlist(removeBtn.dataset.id); return; }
  const recheckBtn = e.target.closest('.recheck-btn');
  if(recheckBtn){
    const item = loadWatchlist().find(x => x.id === recheckBtn.dataset.id);
    if(!item) return;
    switchTab('check');
    document.getElementById('houseNumber').value = item.houseNumber;
    document.getElementById('streetName').value = item.street;
    document.getElementById('borough').value = item.borough;
    runSearch();
    return;
  }
  const addListingBtn = e.target.closest('.add-listing-btn');
  if(addListingBtn){
    const url = window.prompt('Paste a listing URL (StreetEasy, OpenIgloo, Zillow, etc.):');
    if(url && url.trim()) setWatchlistListingUrl(addListingBtn.dataset.id, url.trim());
    return;
  }
  const removeListingBtn = e.target.closest('.remove-listing-btn');
  if(removeListingBtn){ setWatchlistListingUrl(removeListingBtn.dataset.id, ''); return; }
});
watchlistContainer.addEventListener('change', e => {
  const rentInput = e.target.closest('.cmp-rent');
  if(rentInput) updateWatchlistRent(rentInput.dataset.id, rentInput.value);
});
persistWatchlist(loadWatchlist()); // paint the (n) count on load without touching stored data
