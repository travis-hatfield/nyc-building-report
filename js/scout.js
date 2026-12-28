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
    const pool = listings.filter(a => matches(a, true));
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
        .finally(() => { running--; paint(key); pump(); });
    }
  }

  function want(el){
    const {key, house, street} = el.dataset;
    const have = summaries.get(key);
    if(summaries.has(key) && have !== "error") return;
    summaries.set(key, null);
    queue.push({key, house, street});
    pump();
  }

  function watchSummaries(){
    if(observer) observer.disconnect();
    observer = new IntersectionObserver(entries => entries.forEach(e => {
      if(e.isIntersecting){ observer.unobserve(e.target); want(e.target); }
    }), {rootMargin: "200px"});
    document.querySelectorAll(".scout-summary").forEach(el => observer.observe(el));
  }

  // "65 West 106th Street" -> {house:"65", street:"West 106th Street"}
  function splitAddress(address){
    const m = /^\s*(\d+[A-Z]?(?:-\d+)?)\s+(.+?)\s*$/i.exec(address || "");
    return m ? {house: m[1], street: m[2]} : null;
  }

  function matches(a, anyHood){
    const hood = anyHood ? "" : $("scoutHood").value, max = Number($("scoutMax").value), beds = $("scoutBeds").value;
    if(hood && a.neighborhood !== hood) return false;
    if(max && !(rent(a) <= max)) return false;
    const n = parseInt(a.beds, 10);
    if(beds && !(beds === "2+" ? n >= 2 : n === Number(beds))) return false;
    if($("scoutCats").checked && !yes(a.cats)) return false;
    if($("scoutWD").checked && !yes(a.washerDryer)) return false;
    return true;
  }

  function card(a){
    const split = splitAddress(a.address);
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
    const key = split ? `${split.house} ${split.street}`.toUpperCase() : "";
    const data = split ? `data-house="${esc(split.house)}" data-street="${esc(split.street)}"` : "";
    const saved = split && window.__nyc.isSaved(split.house, split.street);
    return `<div class="aff-project">
      <div class="ap-name">${esc(a.address)}${a.unit ? " #" + esc(a.unit) : ""}</div>
      <div class="ap-addr">${esc(a.neighborhood)}</div>
      <div class="ap-meta">${meta}${dealBadge(a)}</div>
      ${notes ? `<div class="ap-tiers">${notes}</div>` : ""}
      ${split ? `<div class="ap-tiers scout-summary" data-key="${esc(key)}" ${data}>${esc(summaryText(summaries.get(key)))}</div>` : ""}
      <div class="ap-actions">
        ${split ? `<button type="button" class="scout-report" ${data}>Building report</button>` : ""}
        ${split ? `<button type="button" class="scout-save" ${data} data-price="${a.price || ""}" data-link="${esc(a.link || "")}"${saved ? " disabled" : ""}>${saved ? "✓ In Watchlist" : "Save to Watchlist"}</button>` : ""}
        ${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">StreetEasy ↗</a>` : ""}
      </div>
    </div>`;
  }

  function render(){
    const shown = listings.filter(a => matches(a)).sort((x, y) => (y.score || 0) - (x.score || 0) || rent(x) - rent(y));
    const found = listings.length && $("scoutMode").value === "latest" ? ` from ${listings[0].dateFound}` : "";
    $("scoutCount").textContent = listings.length ? `${shown.length} of ${listings.length} listings${found}` : "";
    typicalOf = typicalRents(listings);
    $("scoutList").innerHTML = (listings.length ? chartHtml() : "") + (shown.length
      ? `<div class="aff-project-list">${shown.map(card).join("")}</div>`
      : `<p class="hint">${listings.length ? "No listings match these filters." : $("scoutMode").value === "saved" ? "No saved apartments yet." : "No daily listings found."}</p>`);
    watchSummaries();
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
    ["scoutHood","scoutBeds","scoutCats","scoutWD"].forEach(id => $(id).addEventListener("change", render));
    $("scoutMax").addEventListener("input", render);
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
