// Affordable tab: live Housing Connect lotteries and HDC re-rentals.
// Self-contained; talks only to the DOM nodes
// it injects at the top of #tab-affordable.
(function(){
  "use strict";
  const HC_PAGE = id => `https://housingconnect.nyc.gov/PublicWeb/details/${id}`;
  const PROFILE_KEY = "nycAptAffordProfile";
  const CACHE_KEY = "nycAptLotteryCache2";
  const CACHE_MS = 30 * 60 * 1000;

  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
  const fmt = n => n == null ? "?" : "$" + Math.round(n).toLocaleString();

  async function getJSON(url, opts, ms){
    const r = await fetch(url, Object.assign({}, opts, {signal: AbortSignal.timeout(ms || 60000)}));
    if(!r.ok) throw new Error(r.status + " from " + url);
    return r.json();
  }

  // true / false / null (unknown = maybe)
  function fits(unit, size, income){
    if(!size || !income) return null;
    const row = unit.limits.find(r => r.hh === size) || unit.limits.find(r => r.hh == null);
    if(!row) return null;
    if(row.min != null && income < row.min) return false;
    if(row.max != null && income > row.max) return false;
    return true;
  }

  // Bedroom counts in any of the sources' spellings: "Studio", "1 BR", "2br",
  // "1-Bedroom, 3-Bedroom". Empty when the source doesn't say.
  function bedCounts(text){
    const t = String(text || "").toLowerCase();
    const counts = [...t.matchAll(/(\d+)\s*-?\s*(?:br|bed)/g)].map(m => Number(m[1]));
    if(/studio/.test(t)) counts.push(0);
    return counts;
  }
  // Both filters keep a listing whose borough or size is unknown: hiding it would look like
  // there is nothing to apply for.
  const wantedBeds = () => { const v = document.getElementById("liveBeds").value; return v === "" ? null : Number(v); };
  function bedsMatch(text, want){
    const counts = bedCounts(text);
    return want == null || !counts.length || counts.some(n => want === 3 ? n >= 3 : n === want);
  }
  function boroughMatch(borough){
    const want = document.getElementById("liveBorough").value, have = String(borough || "").toLowerCase();
    return !want || !have || have === "unknown" || have === want;
  }
  const isFiltered = () => !!document.getElementById("liveBorough").value || wantedBeds() != null || document.getElementById("liveOnlyFit").checked;

  function loadProfile(){ try{ return JSON.parse(localStorage.getItem(PROFILE_KEY)) || {}; }catch(e){ return {}; } }
  function saveProfile(p){ try{ localStorage.setItem(PROFILE_KEY, JSON.stringify(p)); }catch(e){} }

  let lotteries = null; // detailed, cached
  let lotteriesPartial = false;

  async function loadLotteries(force){
    if(!force){
      try{
        const c = JSON.parse(localStorage.getItem(CACHE_KEY));
        if(c && Date.now() - c.t < CACHE_MS){ lotteries = c.data; lotteriesPartial = false; return; }
      }catch(e){}
    }
    const data = await getJSON("/api/lotteries", {});
    lotteries = data.lotteries;
    lotteriesPartial = data.partial;
    if(data.partial) return; // ask again next time instead of keeping an incomplete list
    try{ localStorage.setItem(CACHE_KEY, JSON.stringify({t: Date.now(), data: lotteries})); }catch(e){}
  }

  function deadlineHtml(l){
    if(l.deadline) return `<span>Deadline <strong>${esc(l.deadline)}</strong></span>`;
    if(l.endsInDays == null) return "";
    return `<span>Closes in <strong>${l.endsInDays} day${l.endsInDays === 1 ? "" : "s"}</strong></span>`;
  }

  function lotteryHtml(l, size, income, onlyFit){
    if(!boroughMatch(l.borough)) return "";
    const beds = wantedBeds();
    const rows = l.units.map(u => ({u, f: fits(u, size, income)})).filter(x => (!onlyFit || x.f !== false) && bedsMatch(x.u.unitSize, beds));
    if(!rows.length) return "";
    const badge = f => f === true ? '<span style="color:#2e9e5b">✓ fits</span>' : f === false ? '<span style="color:#c0392b">✗ out of range</span>' : '<span style="color:var(--muted)">? maybe</span>';
    const lim = u => { const r = u.limits.find(x => x.hh === size); return r ? `${fmt(r.min)} to ${fmt(r.max)}` : "set household size"; };
    return `<div class="aff-project">
      <div class="ap-name">${esc(l.name)}</div>
      <div class="ap-addr">${esc(l.address)}${l.neighborhood ? " · " + esc(l.neighborhood) : ""}</div>
      <div class="ap-meta"><span>${esc(l.borough)}</span>${deadlineHtml(l)}</div>
      <div class="ap-tiers">${rows.map(x => `<div>${esc(x.u.unitSize)} · ${fmt(x.u.rent)}/mo · ${x.u.ami || "?"}% AMI · income ${esc(lim(x.u))} ${badge(x.f)}</div>`).join("")}</div>
      <div class="ap-actions"><a href="${esc(HC_PAGE(l.id))}" target="_blank" rel="noopener">Housing Connect ↗</a></div>
    </div>`;
  }

  function renderLotteries(){
    const el = document.getElementById("liveLotteries");
    if(!lotteries){ return; }
    const size = Number(document.getElementById("liveHH").value) || null;
    const income = Number(document.getElementById("liveIncome").value) || null;
    const onlyFit = document.getElementById("liveOnlyFit").checked;
    const cards = lotteries.map(l => lotteryHtml(l, size, income, onlyFit)).filter(Boolean);
    el.innerHTML = cards.length ? `<div class="aff-project-list">${cards.join("")}</div>` : '<p class="hint">No open lotteries match these filters.</p>';
    document.getElementById("liveStatus").textContent = `${isFiltered() ? `${cards.length} of ` : ""}${lotteries.length} open rental lotteries.${lotteriesPartial ? " Housing Connect did not return the full list, so some may be missing." : ""}`;
  }

  async function runLotteries(force){
    const st = document.getElementById("liveStatus");
    st.innerHTML = '<span class="loading"><span class="spinner"></span> Loading open lotteries (can take up to a minute)…</span>';
    try{ await loadLotteries(force); renderLotteries(); }
    catch(e){ st.innerHTML = '<span class="err">⚠ Housing Connect is slow or unavailable. Try again later.</span>'; }
  }

  let hdcData = null;
  function renderHdc(){
    if(!hdcData) return;
    const beds = wantedBeds();
    const rows = hdcData.filter(c => boroughMatch(c.borough) && bedsMatch(c.bedrooms, beds));
    document.getElementById("liveHdc").innerHTML = rows.length ? `<div class="aff-project-list">${rows.map(c => `<div class="aff-project">
        <div class="ap-name">${esc(c.building)}</div>
        <div class="ap-addr">${esc(c.address || "")} · ${esc(c.borough)}</div>
        <div class="ap-meta"><span>${esc(c.bedrooms || "?")}</span><span>${esc(c.rentRange || "rent n/a")}</span>${c.seniors ? "<span>Seniors only</span>" : ""}${c.accessible ? `<span>${esc(c.accessible)}</span>` : ""}</div>
        ${c.ad ? `<div class="ap-actions"><a href="${esc(c.ad)}" target="_blank" rel="noopener">Ad with income table ↗</a></div>` : ""}
      </div>`).join("")}</div>` : `<p class="hint">${hdcData.length ? "No HDC re-rentals match these filters." : "No HDC re-rentals listed right now."}</p>`;
  }

  async function runHdc(){
    const el = document.getElementById("liveHdc");
    el.innerHTML = '<span class="loading"><span class="spinner"></span> Loading HDC re-rentals…</span>';
    try{
      hdcData = await getJSON("/api/hdc", {}, 30000);
      renderHdc();
    }catch(e){ el.innerHTML = '<span class="err">⚠ HDC unavailable right now.</span>'; }
  }

  let agentsData = null;
  let agentsError = null;

  // Status lines above the agent listings. An empty list must never look like "no listings"
  // when the real cause is a missing setup or a failing source.
  function agentsNotes(data, shown){
    if(!data.configured) return '<p class="err">⚠ Agent and landlord listings are not connected. The feed needs Upstash Redis set up in Vercel (UPSTASH_REDIS_REST_URL and UPSTASH_REDIS_REST_TOKEN, plus WATCH_SECRET for the watcher). Until then this section stays empty even when listings exist.</p>';
    const src = data.sources || [];
    const failed = src.filter(x => x.checked && !x.ok);
    const unchecked = src.filter(x => !x.checked);
    const ok = src.filter(x => x.checked && x.ok).length;
    const notes = [];
    if(src.length && unchecked.length === src.length)
      return '<p class="err">⚠ The watcher has not checked any pages yet, so there is nothing to show. Listings appear after its first run (the Watch workflow calls /api/watch).</p>';
    if(failed.length) notes.push(`<p class="err">⚠ ${failed.length} of ${src.length} watched page${src.length===1?"":"s"} failed on the last check, so their listings may be missing or out of date: ${failed.map(x => `<span title="${esc(x.error || "")}">${esc(x.name)}</span>`).join(", ")}.</p>`);
    if(unchecked.length) notes.push(`<p class="hint">${unchecked.length} watched page${unchecked.length===1?" has":"s have"} not been checked yet.</p>`);
    const total = (data.listings || []).length;
    let line = `${shown} listing${shown===1?"":"s"} from ${ok} of ${src.length} watched pages. Senior-only and market-rate units are hidden.`;
    if(!shown) line = total ? `No listings match your filters (${total} hidden). Senior-only and market-rate units are hidden.`
      : ok ? `No open listings on the ${ok} page${ok===1?"":"s"} checked successfully.` : "No listings could be read.";
    return `<p class="hint">${line}</p>` + notes.join("");
  }

  function renderAgents(){
    const el = document.getElementById("liveAgents");
    if(agentsError){ el.innerHTML = `<p class="err">⚠ Agent listings could not load (${esc(agentsError)}). This is a problem with the feed, not a sign that there are no listings.</p>`; return; }
    const data = agentsData;
    if(!data) return;
    if(!data.configured){ el.innerHTML = agentsNotes(data, 0); return; }
    {
      const size = Number(document.getElementById("liveHH").value) || null;
      const income = Number(document.getElementById("liveIncome").value) || null;
      const onlyFit = document.getElementById("liveOnlyFit").checked;
      const beds = wantedBeds();
      const rows = data.listings.filter(l => !l.seniors).map(l => ({l, f: fits({limits: l.incomeLimits || []}, size, income)}))
        .filter(x => (!onlyFit || x.f !== false) && boroughMatch(x.l.borough) && bedsMatch(x.l.unitSize, beds));
      const badge = f => f === true ? '<span style="color:#2e9e5b">✓ fits</span>' : f === false ? '<span style="color:#c0392b">✗ out of range</span>' : '<span style="color:var(--muted)">? maybe</span>';
      el.innerHTML = agentsNotes(data, rows.length) +
        (rows.length ? `<div class="aff-project-list">${rows.map(({l, f}) => {
          const r = (l.incomeLimits || []).find(x => x.hh === size) || (l.incomeLimits || []).find(x => x.hh == null);
          return `<div class="aff-project">
          <div class="ap-name">${esc(l.building)}${l.unit ? " #" + esc(l.unit) : ""}</div>
          <div class="ap-addr">${esc(l.address || "")}${l.neighborhood ? " · " + esc(l.neighborhood) : ""}${l.borough !== "unknown" ? " · " + esc(l.borough) : ""}</div>
          <div class="ap-meta"><span>${esc(l.unitSize)}</span>${l.rent ? `<span><strong>${fmt(l.rent)}</strong>/mo</span>` : ""}${l.ami ? `<span>${l.ami}% AMI</span>` : ""}${l.deadline ? `<span>Deadline ${esc(l.deadline)}</span>` : ""}</div>
          <div class="ap-tiers">${r ? `Income ${fmt(r.min)} to ${fmt(r.max)} ` : "Income range not stated "}${badge(f)}${l.howToApply ? `<div>${esc(l.howToApply)}</div>` : ""}${l.notes ? `<div>${esc(l.notes)}</div>` : ""}</div>
          <div class="ap-actions">${l.url ? `<a href="${esc(l.url)}" target="_blank" rel="noopener">Listing ↗</a>` : ""}<a href="${esc(l.sourceUrl)}" target="_blank" rel="noopener">${esc(l.source)} ↗</a></div>
        </div>`; }).join("")}</div>` : "");
    }
  }

  // Fetch once; filter changes re-render from this copy so the page never jumps.
  async function runAgents(){
    try{
      const r = await fetch("/api/affordable-feed", {signal: AbortSignal.timeout(20000)});
      const body = await r.json().catch(() => null);
      if(!r.ok || !body || (body.configured && !Array.isArray(body.listings))) throw new Error((body && body.error) || "server answered " + r.status);
      agentsData = body; agentsError = null;
    }catch(e){
      agentsError = e && e.name === "TimeoutError" ? "timed out" : (e && e.message) || "unknown error";
    }
    renderAgents();
  }

  let started = false;
  function init(){
    const tab = document.getElementById("tab-affordable");
    if(!tab) return;
    const p = loadProfile();
    const box = document.createElement("div");
    box.className = "card no-tilt";
    box.innerHTML = `
      <div class="section-title"><h2>Open Lotteries &amp; Re-rentals</h2></div>
      <p class="hint">Live rental lotteries from NYC Housing Connect and HDC re-rentals. Matching uses the income range for your household size, not the AMI label. Your details stay on this device.</p>
      <div class="row3" style="margin-top:14px;">
        <div class="field"><label for="liveHH">Household size</label>
          <select id="liveHH"><option value="">Any</option>${[1,2,3,4,5,6].map(n => `<option value="${n}"${p.hh == n ? " selected" : ""}>${n}</option>`).join("")}</select></div>
        <div class="field"><label for="liveIncome">Annual household income</label>
          <input type="number" id="liveIncome" min="0" step="1000" placeholder="e.g. 85000" value="${esc(p.income || "")}"></div>
        <div class="field"><label for="liveBorough">Borough</label>
          <select id="liveBorough"><option value="">All NYC</option>${["Manhattan","Brooklyn","Queens","Bronx","Staten Island"].map(b => `<option value="${b.toLowerCase()}"${p.borough === b.toLowerCase() ? " selected" : ""}>${b}</option>`).join("")}</select></div>
      </div>
      <div class="row3" style="margin-top:10px;">
        <div class="field"><label for="liveBeds">Bedrooms</label>
          <select id="liveBeds"><option value="">Any</option>${["Studio","1","2","3 or more"].map((t, n) => `<option value="${n}"${p.beds === String(n) ? " selected" : ""}>${t}</option>`).join("")}</select></div>
        <div class="field"><label>&nbsp;</label><label style="display:flex;gap:6px;align-items:center;"><input type="checkbox" id="liveOnlyFit"${p.onlyFit ? " checked" : ""}> Hide out of range</label></div>
      </div>
      <p class="hint">Filters apply to all three lists below. Listings that don't state a borough or size stay visible.</p>
      <div class="actions"><button id="liveRefresh">Refresh lotteries</button></div>
      <div id="liveStatus" class="nearby-status" style="min-height:28px"></div>
      <div id="liveLotteries" style="min-height:140px"></div>
      <h3 style="margin-top:22px;">HDC re-rentals</h3>
      <div id="liveHdc" style="min-height:140px"></div>
      <h3 style="margin-top:22px;">Agent &amp; landlord re-rentals</h3>
      <div id="liveAgents" style="min-height:140px"></div>`;
    tab.insertBefore(box, tab.firstChild);
    const onChange = () => {
      saveProfile({hh: document.getElementById("liveHH").value, income: document.getElementById("liveIncome").value, onlyFit: document.getElementById("liveOnlyFit").checked,
        borough: document.getElementById("liveBorough").value, beds: document.getElementById("liveBeds").value});
      renderLotteries(); renderHdc(); renderAgents();
    };
    ["liveHH","liveIncome","liveOnlyFit","liveBorough","liveBeds"].forEach(id => document.getElementById(id).addEventListener("change", onChange));
    document.getElementById("liveRefresh").addEventListener("click", () => runLotteries(true));
    // Load when the tab is first opened
    const start = () => {
      if(started) return; started = true; runLotteries(false); runHdc(); runAgents();
    };
    document.querySelectorAll('[data-tab="affordable"]').forEach(b => b.addEventListener("click", start));
    if(tab.classList.contains("active")) start();
  }

  if(document.readyState === "loading") document.addEventListener("DOMContentLoaded", init); else init();
  window.__affLive = {fits, agentsNotes, bedCounts};
})();
