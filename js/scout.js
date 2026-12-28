// Scout tab: the Daily apartment scout's listings, with filters and a one-click
// building report. Reads /api/scout, which reads the scout's Google Sheet.
(function(){
  "use strict";
  const REFRESH_MS = 120000;
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt = n => n == null ? "?" : "$" + Math.round(n).toLocaleString("en-US");
  const $ = id => document.getElementById(id);
  const rent = a => a.netEffective || a.price;
  const yes = v => /^yes$/i.test(v || "");

  // Typical rent: the median net rent of listings in the same neighborhood with the same
  // bedroom count, when there are at least 3. Never mixes sizes: a 3BR against mostly 1BRs
  // says nothing about whether it is a good price.
  const median = xs => {
    const v = xs.filter(n => n > 0).sort((a, b) => a - b);
    if(!v.length) return null;
    const m = Math.floor(v.length / 2);
    return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
  };
  const bedsKey = a => /studio/i.test(a.beds || "") ? "0" : (/\d+/.exec(a.beds || "") || [""])[0];
  function typicalRents(all){
    const groups = new Map();
    const add = (k, a) => { if(!groups.has(k)) groups.set(k, []); groups.get(k).push(rent(a)); };
    all.forEach(a => { if(a.neighborhood && bedsKey(a)) add(`${a.neighborhood}|${bedsKey(a)}`, a); });
    return a => {
      const g = bedsKey(a) && groups.get(`${a.neighborhood}|${bedsKey(a)}`);
      return g && g.length >= 3 ? {rent: median(g), n: g.length} : null;
    };
  }
  let typicalOf = () => null;
  function dealBadge(a){
    const t = typicalOf(a), r = rent(a);
    if(!t || !r) return "";
    const diff = r - t.rent;
    if(Math.abs(diff) < t.rent * 0.03) return `<span class="scout-deal even" title="Median of ${t.n} similar listings">About typical</span>`;
    const word = diff < 0 ? "below" : "above";
    return `<span class="scout-deal ${diff < 0 ? "good" : "high"}" title="Median of ${t.n} similar listings: ${fmt(t.rent)}">${fmt(Math.abs(diff))} ${word} typical</span>`;
  }

  // Median rent per neighborhood for the listings that pass every filter except
  // neighborhood, as bars. Clicking a bar filters to that neighborhood.
  function chartHtml(){
    const hood = $("scoutHood").value;
    const pool = listings.filter(a => matches(a, true) && (!$("scoutClean").checked || isClean(a)));
    const byHood = new Map();
    pool.forEach(a => { if(a.neighborhood && rent(a)) { if(!byHood.has(a.neighborhood)) byHood.set(a.neighborhood, []); byHood.get(a.neighborhood).push(rent(a)); } });
    const rows = [...byHood].map(([name, rs]) => ({name, n: rs.length, med: median(rs)})).sort((x, y) => x.med - y.med);
    if(rows.length < 2) return "";
    const max = Math.max(...rows.map(r => r.med));
    return `<div class="scout-chart">
      <h3 class="tr-h">Median rent by neighborhood</h3>
      ${rows.map(r => `<button type="button" class="scout-bar-row${r.name === hood ? " active" : ""}" data-hood="${esc(r.name)}" aria-pressed="${r.name === hood}">
        <span class="scout-bar-name">${esc(r.name)}</span>
        <span class="scout-bar-track"><span class="scout-bar" style="width:${r.med / max * 100}%"></span></span>
        <span class="scout-bar-val">${fmt(r.med)} <small>(${r.n})</small></span>
      </button>`).join("")}
      <p class="wc-note">Tap a neighborhood to filter. Counts in brackets.${$("scoutBeds").value ? "" : " Mixes apartment sizes; pick a bedroom count for a fair comparison."}</p>
    </div>`;
  }

  let listings = [];
  let signature = "";
  let started = false;

  // Building summaries load as cards scroll into view, a few at a time, once per building.
  const summaries = new Map();
  const queue = [];
  let running = 0, observer = null;

  function summaryText(r){
    if(r === "error") return "Couldn't check city records";
    if(!r) return "Checking city records…";
    const v = r.open ? `${r.open} open violation${r.open === 1 ? "" : "s"}${r.classC ? ` (${r.classC} hazardous)` : ""}` : "No open violations found";
    return `${v} · ${r.complaints} complaint${r.complaints === 1 ? "" : "s"} in the past year`;
  }

  function paint(key){
    document.querySelectorAll(".scout-summary").forEach(el => {
      if(el.dataset.key === key) el.textContent = summaryText(summaries.get(key));
    });
  }

  function pump(){
    while(running < 3 && queue.length){
      const {key, house, street} = queue.shift();
      running++;
      window.__nyc.buildingSummary(house, street)
        .then(r => summaries.set(key, r), () => summaries.set(key, "error"))
        .finally(() => { running--; paint(key); if($("scoutClean").checked) renderSoon(); pump(); });
    }
  }

  function want({key, house, street}){
    const have = summaries.get(key);
    if(summaries.has(key) && have !== "error") return;
    summaries.set(key, null);
    queue.push({key, house, street});
    pump();
  }

  // Background lookups change what the filters and sorting show: redraw at most twice a second.
  let renderTimer = null;
  function renderSoon(){
    if(renderTimer) return;
    renderTimer = setTimeout(() => { renderTimer = null; render(); }, 500);
  }

  // Where each building is and how long the commute takes. Looked up only when the map or
  // the commute sort needs it, or as cards scroll into view once an anchor is saved.
  const places = new Map(); // key -> null while loading, {lat, lon, commute}, or "error"
  const placeQueue = [];
  let placing = 0, anchorKey = "";
  function locate(b){
    if(places.has(b.key)) return;
    places.set(b.key, null);
    placeQueue.push(b);
    pumpPlaces();
  }
  function pumpPlaces(){
    while(placing < 3 && placeQueue.length){
      const b = placeQueue.shift(), forAnchor = anchorKey;
      placing++;
      window.__nyc.locateBuilding(b.house, b.street)
        .then(async at => ({...at, commute: await window.__nyc.commuteFromBuilding(at)}))
        .then(p => p, () => "error")
        .then(p => {
          placing--;
          if(forAnchor === anchorKey) places.set(b.key, p); // else the anchor changed: stale
          paintCommute(b.key);
          if($("scoutSort").value === "commute") renderSoon(); else if(mapOpen) drawPinsSoon();
          pumpPlaces();
        });
    }
  }
  // A new commute anchor makes every estimate out of date.
  function checkAnchor(){
    const a = window.__nyc.commuteAnchor(), now = a ? `${a.lat},${a.lon}` : "";
    if(now === anchorKey) return;
    anchorKey = now;
    places.clear();
    placeQueue.length = 0;
  }
  const minutes = a => { const p = placeOf(a); return p && p.commute ? p.commute.minutes : null; };
  const placeOf = a => { const b = building(a), p = b && places.get(b.key); return p && p !== "error" ? p : null; };
  function commuteHtml(key){
    const p = places.get(key);
    return p && p.commute ? `Commute <a href="${esc(p.commute.url)}" target="_blank" rel="noopener" title="Estimate. Opens Google Maps.">${p.commute.html}</a>` : "";
  }
  function paintCommute(key){
    document.querySelectorAll(".scout-commute").forEach(el => { if(el.dataset.key === key) el.innerHTML = commuteHtml(key); });
  }

  function watchSummaries(){
    if(observer) observer.disconnect();
    observer = new IntersectionObserver(entries => entries.forEach(e => {
      if(!e.isIntersecting) return;
      observer.unobserve(e.target);
      want(e.target.dataset);
      if(anchorKey) locate({...e.target.dataset});
    }), {rootMargin: "200px"});
    document.querySelectorAll(".scout-summary").forEach(el => observer.observe(el));
  }

  // "65 West 106th Street" -> {house:"65", street:"West 106th Street"}
  function splitAddress(address){
    const m = /^\s*(\d+[A-Z]?(?:-\d+)?)\s+(.+?)\s*$/i.exec(address || "");
    return m ? {house: m[1], street: m[2]} : null;
  }

  // The building a listing is in, or null when its address has no street number.
  function building(a){
    const split = splitAddress(a.address);
    return split && {...split, key: `${split.house} ${split.street}`.toUpperCase()};
  }
  const summaryOf = a => { const b = building(a); return b && summaries.get(b.key); };
  const isClean = a => { const s = summaryOf(a); return !!s && s !== "error" && s.open === 0; };
  const rentHopOnly = a => /renthop only/i.test(`${a.flag || ""} ${a.notes || ""}`);

  // Every filter except No open violations, which needs a city lookup per building.
  function matches(a, anyHood){
    const hood = anyHood ? "" : $("scoutHood").value, max = Number($("scoutMax").value), beds = $("scoutBeds").value;
    if(hood && a.neighborhood !== hood) return false;
    if(max && !(rent(a) <= max)) return false;
    const n = parseInt(a.beds, 10);
    if(beds && !(beds === "2+" ? n >= 2 : n === Number(beds))) return false;
    if($("scoutCats").checked && !yes(a.cats)) return false;
    if($("scoutWD").checked && !yes(a.washerDryer)) return false;
    if($("scoutVerified").checked && rentHopOnly(a)) return false;
    return true;
  }

  function card(a){
    const split = building(a);
    const meta = [
      a.beds && `<span>${esc(a.beds)}</span>`,
      `<span><strong>${fmt(a.price)}</strong>/mo</span>`,
      a.netEffective && a.netEffective !== a.price && `<span>net ${fmt(a.netEffective)}</span>`,
      a.sqft && `<span>${a.sqft} sqft</span>`,
      a.daysOnMarket !== "" && a.daysOnMarket != null && `<span>${esc(a.daysOnMarket)} days listed</span>`,
      yes(a.cats) && "<span>Cats OK</span>",
      yes(a.washerDryer) && "<span>Washer/dryer</span>"
    ].filter(Boolean).join("");
    const notes = [a.concession, a.priceChange, a.flag, a.notes].filter(Boolean).map(t => `<div>${esc(t)}</div>`).join("");
    const key = split ? split.key : "";
    const data = split ? `data-house="${esc(split.house)}" data-street="${esc(split.street)}"` : "";
    const saved = split && window.__nyc.isSaved(split.house, split.street);
    return `<div class="aff-project">
      <div class="ap-name">${esc(a.address)}${a.unit ? " #" + esc(a.unit) : ""}</div>
      <div class="ap-addr">${esc(a.neighborhood)}</div>
      <div class="ap-meta">${meta}${dealBadge(a)}</div>
      ${notes ? `<div class="ap-tiers">${notes}</div>` : ""}
      ${split ? `<div class="ap-tiers scout-summary" data-key="${esc(key)}" ${data}>${esc(summaryText(summaries.get(key)))}</div>
      <div class="ap-tiers scout-commute" data-key="${esc(key)}">${commuteHtml(key)}</div>` : ""}
      <div class="ap-actions">
        ${split ? `<button type="button" class="scout-report" ${data}>Building report</button>` : ""}
        ${split ? `<button type="button" class="scout-save" ${data} data-price="${a.price || ""}" data-link="${esc(a.link || "")}"${saved ? " disabled" : ""}>${saved ? "✓ In Watchlist" : "Save to Watchlist"}</button>` : ""}
        ${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">StreetEasy ↗</a>` : ""}
      </div>
    </div>`;
  }

  const byScore = (x, y) => (y.score || 0) - (x.score || 0) || rent(x) - rent(y);
  const last = v => v == null || Number.isNaN(v) ? Infinity : v; // unknown sorts to the end
  const SORTS = {
    score: () => 0,
    rent: a => last(rent(a)),
    deal: a => { const t = typicalOf(a), r = rent(a); return t && r ? r - t.rent : Infinity; },
    new: a => last(a.daysOnMarket === "" || a.daysOnMarket == null ? null : Number(a.daysOnMarket)),
    commute: a => last(minutes(a))
  };

  // Says what the list is still waiting for or leaves out, so a short list isn't misread.
  function noteText(pool, sort, clean){
    const notes = [];
    if(clean){
      const states = pool.map(a => building(a) ? summaryOf(a) : "error");
      const waiting = states.filter(s => s == null).length, failed = states.filter(s => s === "error").length;
      if(waiting) notes.push(`Checking city records for ${waiting} more listing${waiting === 1 ? "" : "s"}…`);
      if(failed) notes.push(`${failed} couldn't be checked and ${failed === 1 ? "is" : "are"} not shown.`);
    }
    if(sort === "commute"){
      const waiting = pool.filter(a => { const b = building(a); return b && places.get(b.key) === null; }).length;
      if(!anchorKey) notes.push("Save a commute anchor in Renter Tools to sort by commute.");
      else if(waiting) notes.push(`Estimating ${waiting} more commute${waiting === 1 ? "" : "s"}…`);
    }
    return notes.join(" ");
  }

  let mapOpen = false, mapParts = null, pinTimer = null, shownNow = [], fittedTo = "";
  function drawPinsSoon(){
    if(pinTimer) return;
    pinTimer = setTimeout(() => { pinTimer = null; drawPins(); }, 400);
  }
  async function toggleMap(){
    mapOpen = !mapOpen;
    $("scoutMap").hidden = !mapOpen;
    $("scoutMapBtn").textContent = mapOpen ? "Hide map" : "Show map";
    $("scoutMapBtn").setAttribute("aria-expanded", String(mapOpen));
    if(!mapOpen) return;
    if(!mapParts){
      mapParts = window.__nyc.newMap($("scoutMap"));
      mapParts.catch(() => { mapParts = null; $("scoutMap").innerHTML = '<p class="hint">The map could not load. The list below still has every listing.</p>'; });
    }
    render();
  }
  // One pin per building, labeled with its lowest rent. The view only moves when the set of
  // listings changes, not while pins are still arriving after someone has panned the map.
  async function drawPins(){
    if(!mapOpen || !mapParts) return;
    const parts = await mapParts.catch(() => null);
    if(!parts) return;
    const {L, map} = parts;
    if(parts.layer) parts.layer.remove();
    parts.layer = L.layerGroup().addTo(map);
    const byBuilding = new Map();
    shownNow.forEach(a => { const b = building(a); if(b && placeOf(a)){ if(!byBuilding.has(b.key)) byBuilding.set(b.key, []); byBuilding.get(b.key).push(a); } });
    const points = [];
    byBuilding.forEach(units => {
      const p = placeOf(units[0]), low = Math.min(...units.map(rent).filter(Boolean));
      points.push([p.lat, p.lon]);
      L.marker([p.lat, p.lon], {title: units[0].address, icon: L.divIcon({className: "scout-pin", iconSize: [46, 22], iconAnchor: [23, 11],
        html: `<span>${Number.isFinite(low) ? "$" + (low / 1000).toFixed(1) + "k" : "?"}</span>`})})
        .bindPopup(`<b>${esc(units[0].address)}</b>` + units.map(a => `<br>${a.unit ? "#" + esc(a.unit) + " · " : ""}${esc(a.beds)} · ${fmt(rent(a))}`).join("")
          + (p.commute ? `<br>~${p.commute.minutes} min commute` : "")).addTo(parts.layer);
    });
    const anchor = window.__nyc.commuteAnchor();
    if(anchor) L.marker([anchor.lat, anchor.lon], {title: "Commute anchor", icon: L.divIcon({className: "bm-home", html: "<span>★</span>", iconSize: [26, 26], iconAnchor: [13, 13]})})
      .bindPopup(`<b>Commute anchor</b><br>${esc(anchor.label)}`).addTo(parts.layer);
    map.invalidateSize();
    const wanted = shownNow.map(a => a.address).sort().join("|");
    const waiting = shownNow.some(a => { const b = building(a); return b && places.get(b.key) === null; });
    if(points.length && fittedTo !== wanted){
      map.fitBounds(points, {padding: [24, 16], maxZoom: 16});
      if(!waiting) fittedTo = wanted;
    } else if(!points.length && !fittedTo) map.setView([40.76, -73.98], 12);
  }

  function render(){
    checkAnchor();
    typicalOf = typicalRents(listings);
    const sort = $("scoutSort").value, clean = $("scoutClean").checked;
    const pool = listings.filter(a => matches(a));
    if(clean) listings.filter(a => matches(a, true)).forEach(a => { const b = building(a); if(b && !summaries.has(b.key)) want(b); });
    if(mapOpen || (sort === "commute" && anchorKey)) pool.forEach(a => { const b = building(a); if(b) locate(b); });
    const key = SORTS[sort];
    const compare = (x, y) => { const p = key(x), q = key(y); return p === q ? byScore(x, y) : p < q ? -1 : 1; };
    const shown = pool.filter(a => !clean || isClean(a)).sort(compare);
    shownNow = shown;
    $("scoutNote").textContent = noteText(pool, sort, clean);
    const found = listings.length && $("scoutMode").value === "latest" ? ` from ${listings[0].dateFound}` : "";
    $("scoutCount").textContent = listings.length ? `${shown.length} of ${listings.length} listings${found}` : "";
    $("scoutList").innerHTML = (listings.length ? chartHtml() : "") + (shown.length
      ? `<div class="aff-project-list">${shown.map(card).join("")}</div>`
      : `<p class="hint">${listings.length ? (clean && pool.length ? "No buildings without open violations so far." : "No listings match these filters.") : $("scoutMode").value === "saved" ? "No saved apartments yet." : "No daily listings found."}</p>`);
    watchSummaries();
    if(mapOpen) drawPins();
  }

  async function save(button){
    const {house, street, price, link} = button.dataset;
    button.disabled = true;
    button.textContent = "Saving…";
    const ok = await window.__nyc.saveFromScout({house, street, price: Number(price), link}).catch(() => false);
    if(ok) render(); // other units in the same building now show as saved too
    else { button.disabled = false; button.textContent = "Couldn't save, try again"; }
  }

  function fillNeighborhoods(){
    const select = $("scoutHood"), current = select.value;
    const names = [...new Set(listings.map(a => a.neighborhood).filter(Boolean))];
    select.innerHTML = '<option value="">All</option>' + names.map(n => `<option>${esc(n)}</option>`).join("");
    select.value = names.includes(current) ? current : "";
  }

  async function load(quiet){
    const mode = $("scoutMode").value;
    if(!quiet){ $("scoutCount").textContent = ""; $("scoutList").innerHTML = '<span class="loading"><span class="spinner"></span> Loading scout listings…</span>'; }
    try{
      const res = await fetch("/api/scout" + (mode === "latest" ? "?tab=latest" : ""), {signal: AbortSignal.timeout(20000)});
      if(!res.ok) throw new Error(res.status);
      const data = await res.json();
      if(mode !== $("scoutMode").value) return; // the view changed while loading
      const next = mode + JSON.stringify(data);
      if(quiet && next === signature) return;
      signature = next;
      listings = data;
      fillNeighborhoods();
      render();
    }catch(e){
      if(!quiet) $("scoutList").innerHTML = '<span class="err">⚠ Scout sheet unavailable. Share it as "Anyone with the link can view".</span>';
    }
  }

  // Fill the Check an Address form and run its search. Scout listings are all in Manhattan.
  function runReport(house, street){
    const search = $("searchBtn");
    if(search.disabled) return;
    $("houseNumber").value = house;
    $("streetName").value = street;
    $("borough").value = "MANHATTAN";
    $("daysOnMarket").value = "";
    $("ueInput").value = "";
    document.querySelector('.tab-btn[data-tab="check"]').click();
    search.click();
    window.scrollTo(0, 0);
  }

  function init(){
    const panel = $("tab-scout");
    if(!panel) return;
    const active = () => !document.hidden && panel.classList.contains("active");
    ["scoutHood","scoutBeds","scoutCats","scoutWD","scoutSort","scoutVerified"].forEach(id => $(id).addEventListener("change", render));
    $("scoutMax").addEventListener("input", render);
    // Turning the filter on gives buildings whose check failed another try.
    $("scoutClean").addEventListener("change", () => {
      summaries.forEach((v, k) => { if(v === "error") summaries.delete(k); });
      render();
    });
    $("scoutMapBtn").addEventListener("click", toggleMap);
    $("scoutMode").addEventListener("change", () => load(false));
    $("scoutList").addEventListener("click", e => {
      const report = e.target.closest(".scout-report");
      if(report) runReport(report.dataset.house, report.dataset.street);
      const saveButton = e.target.closest(".scout-save");
      if(saveButton) save(saveButton);
      const bar = e.target.closest(".scout-bar-row");
      if(bar){
        $("scoutHood").value = $("scoutHood").value === bar.dataset.hood ? "" : bar.dataset.hood;
        render();
      }
    });
    const start = () => {
      if(started){ render(); return; }
      started = true;
      load(false);
      setInterval(() => { if(active()) load(true); }, REFRESH_MS);
      document.addEventListener("visibilitychange", () => { if(active()) load(true); });
    };
    document.querySelectorAll('[data-tab="scout"]').forEach(b => b.addEventListener("click", start));
  }

  window.__scout = {typicalRents, median};

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
