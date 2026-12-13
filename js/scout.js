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

  let listings = [];
  let signature = "";
  let started = false;

  // "65 West 106th Street" -> {house:"65", street:"West 106th Street"}
  function splitAddress(address){
    const m = /^\s*(\d+[A-Z]?(?:-\d+)?)\s+(.+?)\s*$/i.exec(address || "");
    return m ? {house: m[1], street: m[2]} : null;
  }

  function matches(a){
    const hood = $("scoutHood").value, max = Number($("scoutMax").value), beds = $("scoutBeds").value;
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
    return `<div class="aff-project">
      <div class="ap-name">${esc(a.address)}${a.unit ? " #" + esc(a.unit) : ""}</div>
      <div class="ap-addr">${esc(a.neighborhood)}</div>
      <div class="ap-meta">${meta}</div>
      ${notes ? `<div class="ap-tiers">${notes}</div>` : ""}
      <div class="ap-actions">
        ${split ? `<button type="button" class="scout-report" data-house="${esc(split.house)}" data-street="${esc(split.street)}">Building report</button>` : ""}
        ${a.link ? `<a href="${esc(a.link)}" target="_blank" rel="noopener">StreetEasy ↗</a>` : ""}
      </div>
    </div>`;
  }

  function render(){
    const shown = listings.filter(matches).sort((x, y) => (y.score || 0) - (x.score || 0) || rent(x) - rent(y));
    const found = listings.length && $("scoutMode").value === "latest" ? ` from ${listings[0].dateFound}` : "";
    $("scoutCount").textContent = listings.length ? `${shown.length} of ${listings.length} listings${found}` : "";
    $("scoutList").innerHTML = shown.length
      ? `<div class="aff-project-list">${shown.map(card).join("")}</div>`
      : `<p class="hint">${listings.length ? "No listings match these filters." : $("scoutMode").value === "saved" ? "No saved apartments yet." : "No daily listings found."}</p>`;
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
      const b = e.target.closest(".scout-report");
      if(b) runReport(b.dataset.house, b.dataset.street);
    });
    const start = () => {
      if(started) return;
      started = true;
      load(false);
      setInterval(() => { if(active()) load(true); }, REFRESH_MS);
      document.addEventListener("visibilitychange", () => { if(active()) load(true); });
    };
    document.querySelectorAll('[data-tab="scout"]').forEach(b => b.addEventListener("click", start));
  }

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
})();
