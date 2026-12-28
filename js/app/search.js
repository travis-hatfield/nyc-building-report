// Main building search: runSearch, input wiring and stat-card drill-down.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Main search flow ----------
const resultsEl = document.getElementById('results');
const searchBtn = document.getElementById('searchBtn');
const ueInput = document.getElementById('ueInput');
const guessBanner = document.getElementById('guessBanner');
const addrDetails = document.getElementById('addrDetails');
const DEFAULT_TITLE = document.title;
let currentSearch = null; // snapshot of the most recent completed search, for "Save to Watchlist"

async function runSearch(){
  const houseNumber = document.getElementById('houseNumber').value.trim();
  const streetRaw = document.getElementById('streetName').value.trim();
  const borough = document.getElementById('borough').value;
  const daysOnMarket = document.getElementById('daysOnMarket').value.trim();

  if(!houseNumber && !streetRaw){
    formError(ueInput, 'Type an address or paste a listing link.');
    return;
  }
  if(!houseNumber || !streetRaw || !borough) addrDetails.open = true; // the field to fix is in there
  if(!houseNumber || !streetRaw){
    formError(document.getElementById(houseNumber ? 'streetName' : 'houseNumber'), 'Enter both a house number and a street name.');
    return;
  }
  if(!borough){
    formError(document.getElementById('borough'), 'Pick a borough. The city datasets are split by borough.');
    return;
  }

  // Show what is being searched in the one visible box, wherever the search started.
  ueInput.value = appliedInput = `${houseNumber} ${streetRaw}, ${BORO_NAMES[borough] || borough}`;
  guessBanner.classList.remove('show');

  const ctx = {houseNumber, streetTokens: streetTokens(streetRaw), borough};
  // Keep the address in the address bar, so a refresh, bookmark or copied URL
  // reopens this report (autoRunFromUrl below reads the same ?a=&s=&b=).
  // The tab title names the building too, for bookmarks, history and the share sheet.
  document.title = `${houseNumber} ${streetRaw}, ${BORO_NAMES[borough] || borough} | NYC Building Report`;
  try{
    history.replaceState(null, '', `${location.pathname}?${reportQuery(houseNumber, streetRaw, borough)}`);
  }catch(_){ /* sandboxed or file: pages can refuse; the report still works */ }
  const wowUrl = `https://whoownswhat.justfix.org/en/address/${encodeURIComponent(borough)}/${encodeURIComponent(houseNumber)}/${encodeURIComponent(ctx.streetTokens.join(' '))}`;

  // Live rental listings are proprietary (StreetEasy/Zillow/etc. have no open API and
  // block scraping), so we can't pull them inline like the NYC Open Data sections.
  // Instead we build deep links that open each site's page for THIS building, pre-filled
  // with the address, so the user lands on the live inventory in one click.
  const seBoroTok = {MANHATTAN:'new_york', BROOKLYN:'brooklyn', QUEENS:'queens', BRONX:'bronx', 'STATEN ISLAND':'staten-island'}[borough] || 'new_york';
  const cityForBoro = {MANHATTAN:'New York', BROOKLYN:'Brooklyn', QUEENS:'Queens', BRONX:'Bronx', 'STATEN ISLAND':'Staten Island'}[borough] || 'New York';
  const streetSlug = ctx.streetTokens.join(' ').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const hnSlug = houseNumber.toLowerCase().trim();
  const addrString = `${houseNumber} ${streetRaw}, ${cityForBoro}, NY`;
  const listingLinks = {
    streeteasy: `https://streeteasy.com/building/${hnSlug}-${streetSlug}-${seBoroTok}`,
    zillow: `https://www.zillow.com/homes/${encodeURIComponent(addrString)}_rb/`,
    openigloo: `https://www.openigloo.com/listings`,
    google: `https://www.google.com/search?q=${encodeURIComponent(addrString + ' apartments for rent')}`
  };

  searchBtn.disabled = true;
  searchBtn.textContent = 'Searching…';
  startFunFactTicker();
  retrySection = null;
  resultsEl.classList.add('show');
  resultsEl.innerHTML = `
      <!-- Apple-style hero: address, subhead, rating line, primary CTA + text link. Grade
           details populate later once fetchDataset resolves — grade badge lives in the
           top-links row below to keep the existing DOM contract that renderGradeBadge
           depends on, but a hero-scale slot up here mirrors it visually. -->
      <div class="report-hero">
        ${heroSkylineSvg()}
        <p class="eyebrow">Building report</p>
        <h1 class="hero-title">${esc(houseNumber)} ${esc(streetRaw)}.</h1>
        <p class="hero-sub">Everything the public record says about this building, in one place.</p>
        <div class="rating-line">
          <span>${esc(BORO_NAMES[borough]||borough)}</span>
          <span class="dot"></span>
          <span id="heroGradeLine">Rating loading…</span>
          <span id="heroFacts" hidden></span>
          <span class="dot"></span>
          <span>Compiled ${new Date().toLocaleDateString('en-US',{year:'numeric', month:'short', day:'numeric'})}</span>
        </div>
        <div class="hero-ctas">
          <button id="heroSaveBtn" type="button" disabled title="Available when the report finishes loading">Save to Watchlist</button>
          <button id="heroShareBtn" class="cta-text" type="button">Share this report <span class="chev">›</span></button>
          <button id="heroScrollBtn" class="cta-text" type="button">Read the full report <span class="chev">›</span></button>
        </div>
      </div>

      ${reportNavHtml()}

      <!-- Grade canvas: compact ring gauge (SVG, filled in once gradeInfo
           resolves) with the letter/score overlaid at its center via CSS
           grid stacking — same #gradeCanvasLetter/Score/Blurb ids and
           plain textContent/className updates the JS below has always
           used, just visually smaller and paired with a graphic instead
           of one glyph alone in a sea of padding. -->
      <div class="grade-canvas reveal" id="gradeCanvas" style="display:none;">
        <p class="eyebrow">Rating</p>
        <div class="grade-disc" id="gradeDisc">
          <div class="grade-disc-ring" id="gradeCanvasRing"></div>
          <div class="grade-disc-center">
            <div class="letter-huge" id="gradeCanvasLetter">?</div>
            <div class="score-line"><span id="gradeCanvasScore">–</span><small>/100</small></div>
          </div>
        </div>
        <p class="score-blurb" id="gradeCanvasBlurb">Compiling the record from HPD, DOB, DOI, and NYC 311.</p>
        <div id="gradeCanvasReasons"></div>
        <div id="gradeCanvasPeers"></div>
      </div>

      <div class="card full">
        <!-- Slim actions row — Print is unique (not in the hero), commute/parks chips
             carry live data. The hero above already covers Save + Share, and the
             giant grade canvas / hero rating line covers grade — so those old chips
             (gradeBadgeSlot, saveWatchlistBtn, shareReportBtn) are kept hidden here
             via CSS so the JS that populates them stays intact, but no visual
             duplication for the reader. -->
        <div class="top-links top-links-slim">
          <span id="gradeBadgeSlot" hidden></span>
          <button id="saveWatchlistBtn" class="secondary" type="button" hidden>Save to Watchlist</button>
          <button id="shareReportBtn" class="secondary" type="button" hidden>Share</button>
          <button id="printReportBtn" class="secondary" type="button" title="Open browser Print dialog (use 'Save as PDF' for a clean PDF)">Print / PDF</button>
          <span id="parksLinkSlot"></span>
          <span id="commuteChipSlot"></span>
        </div>
        <div class="global-year-row">
          <label for="globalYearFilter">Show records from</label>
          <select id="globalYearFilter">${buildGlobalYearOptionsHtml()}</select>
          <span class="hint" style="margin:0;">— applies the same cutoff to every section below at once (Violations, Complaints, 311, Permits, etc.), instead of setting each one individually.</span>
        </div>
      </div>
      <!-- External sources block — 6 links to other city + civic-tech tools that
           complement the report. Collapsed by default so they don't compete with
           the hero for attention; expanded when the user actually wants them. -->
      <div class="card full external-sources">
        <details>
          <summary>Search this address on other sites <span class="ext-caret" aria-hidden="true">›</span></summary>
          <div class="ext-links">
            <a href="${wowUrl}" target="_blank" rel="noopener">Who Owns What — portfolio, rent-stab &amp; sale history ↗</a>
            <a href="https://hpdonline.nyc.gov/hpdonline/" target="_blank" rel="noopener">HPD Online ↗</a>
            <a href="https://a810-bisweb.nyc.gov/bisweb/bispi00.jsp" target="_blank" rel="noopener">DOB NOW / BIS ↗</a>
            <a href="https://www.landlordwatchlist.com/everylandlord" target="_blank" rel="noopener">Public Advocate's Worst Landlord Watchlist ↗</a>
            <a href="https://www.localize.city/" target="_blank" rel="noopener">Localize.city — permits &amp; construction ↗</a>
            <a href="https://www.floodhelpny.org/" target="_blank" rel="noopener">FloodHelpNY — flood risk ↗</a>
          </div>
          <p class="hint" style="margin-top:10px;">Tip: once you know the owner's name below (see "Registered Owner / Managing Agent"), Ctrl+F for it on the Watchlist page, or search it directly on <a href="https://whoownswhat.justfix.org/en/" target="_blank" rel="noopener">Who Owns What</a> to see every building tied to them.</p>
        </details>
      </div>
      <div id="worstLandlordSlot"></div>
      <div id="rentStabSlot"></div>

      <!-- Trends at a glance: yearly violations/complaints/311 bars, monthly
           call heatmap, open-violation class split. Filled from the rows the
           datasets below already fetched (see trends.js). -->
      <div class="card full" id="sec-trends">
        ${cardHead('📈', 1, '<div class="section-title"><h2>Trends at a Glance</h2></div>')}
        <div class="body">${loadingBlock('violation and complaint trends')}</div>
      </div>

      <!-- On This Block: 311 calls around the building, one dot per address (blockmap.js). -->
      <div class="card full" id="sec-blockmap">
        ${cardHead('📍', 2, '<div class="section-title"><span class="eyebrow-label">NYC 311</span><h2>On This Block</h2></div>')}
        <div class="body">${loadingBlock('the block map')}</div>
      </div>

      <!-- Composite Livability Score: one weighted 0-100 number rolling up
           Building Health, Safety, Transit, Amenities, Noise, and Wellness —
           each category expandable to show the underlying data, same spirit
           as the Building Grade above but covering everything, not just
           HPD/DOB/eviction records. Waits on both the building grade (needs
           every dataset) and the coords-dependent transit/amenity fetches,
           whichever finishes last. -->
      <div class="card" id="sec-livability">
        ${cardHead('📊', 3, '<div class="section-title"><h2>Livability Score</h2></div>')}
        <div class="body">${loadingBlock('the livability score (building health, safety, transit, amenities, noise, wellness)')}</div>
      </div>

      <!-- New section order surfaces value-first: Red Flags summary → the full
           records (violations, DOB complaints, other datasets) → ownership → then
           utility/context (listing sites, transit, tax records, flood zone). Old
           order had Current Listings above Red Flags which pushed the most
           important information five cards down. -->
      <div class="card" id="sec-redflags">
        ${cardHead('🚩', 5, '<div class="section-title"><h2>Possible Red Flags</h2></div>')}
        <div class="body">${loadingBlock('for red flags')}</div>
      </div>
      <!-- Record types with nothing on file, folded into one list by foldEmptySections. -->
      <div class="card" id="sec-clear" hidden></div>
      ${DATASETS.map(ds => {
        // Violations + DOB Complaints get the "Case File" treatment: a doc-style
        // head (serif title, no emoji, tracked source tag) instead of the emoji
        // header the rest of the report still uses — see design review. Icon
        // badges are deliberately skipped there too, same reasoning.
        const isCaseFile = ds.key === 'violations' || ds.key === 'dobComplaints';
        const cardClass = isCaseFile ? 'card case-file-card' : 'card';
        const AGENCY_HUE = {HPD:1, DOB:2, '311':3, DOI:5, DOHMH:6};
        const head = isCaseFile
          ? `<div class="section-title cf-head"><span class="eyebrow-label">${esc(ds.agency)} source</span><h2>${esc(ds.label)}</h2></div>`
          : cardHead(ds.icon, AGENCY_HUE[ds.agency] || 1, `<div class="section-title"><span class="eyebrow-label">${esc(ds.agency)}</span><h2>${esc(ds.label)}</h2></div>`);
        return `<div class="${cardClass}" id="sec-${ds.key}">${head}<div class="body">${loadingBlock(ds.label)}</div></div>`;
      }).join('')}
      <div class="card" id="sec-contacts">
        ${cardHead('📇', 1, '<div class="section-title"><span class="eyebrow-label">HPD</span><h2>Registered Owner / Managing Agent</h2></div>')}
        <div class="body"><p class="empty">Waiting for registration lookup…</p></div>
      </div>
      <div class="card" id="sec-listings">
        ${cardHead('🏙️', 7, '<div class="section-title"><h2>Current Listings for This Building</h2></div>')}
        <div class="top-links" style="margin-top:0;">
          <a href="${listingLinks.streeteasy}" target="_blank" rel="noopener">StreetEasy — this building ↗</a>
          <a href="${listingLinks.zillow}" target="_blank" rel="noopener">Zillow — rentals here ↗</a>
          <a href="${listingLinks.openigloo}" target="_blank" rel="noopener">OpenIgloo — browse listings ↗</a>
          <a href="${listingLinks.google}" target="_blank" rel="noopener">All sites (Google) ↗</a>
        </div>
        <p class="hint" style="margin-top:10px;">These open the live listing pages for <strong>${esc(houseNumber)} ${esc(streetRaw)}</strong> in a new tab — actual availability lives on those sites (no public API exists to show it here). If StreetEasy's building link 404s, the "All sites" search will still surface every current listing.</p>
      </div>
      <div class="card" id="sec-transit">
        ${cardHead('🚇', 1, '<div class="section-title"><span class="eyebrow-label">MTA / NYPD</span><h2>Transit &amp; Safety</h2></div>')}
        <div class="body">${loadingBlock('transit and safety data')}</div>
      </div>
      <div class="card" id="sec-exemptions">
        ${cardHead('💰', 6, '<div class="section-title"><span class="eyebrow-label">DOF</span><h2>Tax Exemptions &amp; Rent Stabilization</h2></div>')}
        <div class="body">${loadingBlock('tax exemption records')}</div>
      </div>
      <div class="card" id="sec-floodzone">
        ${cardHead('🌊', 3, '<div class="section-title"><span class="eyebrow-label">FEMA</span><h2>Flood Zone</h2></div>')}
        <div class="body">${loadingBlock('FEMA flood zone data')}</div>
      </div>
      <div class="card" id="sec-wow">
        ${cardHead('🏢', 2, '<div class="section-title"><span class="eyebrow-label">JustFix</span><h2>Landlord Portfolio</h2></div>')}
        <div class="body">${loadingBlock('landlord portfolio data')}</div>
      </div>
      <div class="card" id="sec-sun">
        ${cardHead('☀️', 4, '<div class="section-title"><span class="eyebrow-label">Astronomical</span><h2>Daylight &amp; Sun Exposure</h2></div>')}
        <div class="body">${loadingBlock('daylight profile')}</div>
      </div>
      <div class="disclaimer">
        Address matching against city datasets is approximate (abbreviations, hyphenated numbers, and duplicate street names can cause mismatches). Always confirm findings using the source links before relying on them.
      </div>
    `;

  // The report renders under the form, below the fold: bring it into view.
  resultsEl.scrollIntoView?.({block:'start'});
  // The form above changes height while the report loads, which shifts the page. Line
  // the report up again at the end unless the reader has started scrolling.
  let readerMoved = false;
  const moved = () => { readerMoved = true; };
  const moveEvents = ['wheel', 'touchmove', 'keydown', 'mousedown'];
  moveEvents.forEach(t => window.addEventListener(t, moved, {passive:true, once:true}));

  let latestRegId = null;
  const resultsByKey = {};

  // Livability Score inputs arrive from two independent async paths (the
  // full dataset settle for building health/noise, the coords-dependent
  // transit/amenity fetch for everything else) — whichever finishes last
  // triggers the render. 'unavailable' (string, not null) distinguishes
  // "we checked and there's nothing" from "hasn't resolved yet".
  let livabilityGradeData = null;   // {gradeInfo, resultsByKey} once set
  let livabilityCoordsData = null;  // {subwayResult, crimeResult, crashResult, amenityResult} | 'unavailable'
  function maybeRenderLivabilityScore(){
    if(livabilityGradeData === null || livabilityCoordsData === null) return; // still waiting on one side
    const body = document.querySelector('#sec-livability .body');
    if(!body) return;
    const result = computeLivabilityScore(livabilityGradeData, livabilityCoordsData);
    body.innerHTML = renderLivabilityScore(result);
  }

  // Pulled out of the Promise.all loop so a single failed dataset (rate limit,
  // network blip) can be retried on its own via the button in errBlock, instead
  // of forcing a full address re-search. The retry handler then calls
  // refreshSummary, so the grade, red flags and trends pick up the new rows.
  async function loadDatasetSection(ds){
    const body = document.querySelector(`#sec-${ds.key} .body`);
    body.innerHTML = loadingBlock(ds.label);
    try{
      const {rows, url, truncated: hitLimit} = await fetchDataset(ds, ctx);
      resultsByKey[ds.key] = {rows, url};
      if(ds.registrationIdField && !latestRegId){
        const withReg = rows.find(r => r[ds.registrationIdField] && r[ds.registrationIdField] !== '0');
        if(withReg) latestRegId = withReg[ds.registrationIdField];
      }
      const truncated = hitLimit ? truncationWarning(ds) : '';
      body.innerHTML = ds.render(rows) + truncated + sourceLinks(ds.landing, url);
    }catch(e){
      body.innerHTML = errBlock(e.message, ds.key) + `<div class="src-links"><a href="${ds.landing}" target="_blank" rel="noopener">Open dataset on NYC Open Data ↗</a></div>`;
    }
  }
  // Track per-dataset promises so coord/BBL-dependent work (transit, flood,
  // sun, exemptions, landlord portfolio) can fire the MOMENT its source
  // dataset resolves instead of waiting for all 9 datasets to settle. In
  // practice this shaves 15–30 seconds off perceived load time — the 311
  // dataset is usually the slowest by an order of magnitude, and it was
  // previously blocking flood/exemptions/portfolio/sun from starting.
  const perKey = {};
  DATASETS.forEach(ds => { perKey[ds.key] = loadDatasetSection(ds); });
  const allDatasetsSettled = Promise.all(Object.values(perKey));

  // Kick off coord- and BBL-dependent work in parallel with the datasets.
  // Each fires as soon as ANY source dataset that carries the value
  // resolves — so if violations comes back in 800ms, transit/flood/sun
  // start immediately, even though 311 might still be running.
  const _waitForFirst = (sources, extract) => new Promise((resolve, reject) => {
    let done = false;
    const check = () => {
      if(done) return;
      const v = extract();
      if(v){ done = true; resolve(v); }
    };
    const srcPromises = sources.map(k => perKey[k]).filter(Boolean);
    srcPromises.forEach(p => p.finally(check));
    // Backstop: if every source dataset settles without producing a value,
    // fall back to waiting on the FULL settled set (a dataset outside our
    // "usual sources" list might still carry the value), then reject if
    // that doesn't yield anything either.
    Promise.all(srcPromises).finally(() => {
      if(done) return;
      allDatasetsSettled.finally(() => {
        if(done) return;
        const v = extract();
        if(v){ done = true; resolve(v); }
        else { done = true; reject(new Error('No source dataset carried the required value.')); }
      });
    });
  });
  const coordsPromise = _waitForFirst(
    ['violations','hpdComplaints','bedbugs','threeOneOne'],
    () => getBuildingCoords(resultsByKey)
  );
  const bblPromise = _waitForFirst(
    ['violations','hpdComplaints','bedbugs','registrations'],
    () => getBuildingBbl(resultsByKey)
  );

  // Fire coord-dependent sections the moment coords are available. Each is
  // independent — a failure in one doesn't hold up the others.
  coordsPromise.then(coords => {
    const transitBody = document.querySelector('#sec-transit .body');
    if(transitBody){
      document.getElementById('parksLinkSlot').innerHTML =
        `<a href="https://www.google.com/maps/search/parks/@${coords.lat},${coords.lon},15z" target="_blank" rel="noopener">Find nearby parks ↗</a>`;
      renderCommuteChip(coords);
      renderBlockMap(coords);
      Promise.allSettled([fetchNearestSubwayStations(coords), fetchCrimeSnapshot(coords), fetchCrashSnapshot(coords), fetchLivabilityAmenities(coords)])
        .then(([subwayResult, crimeResult, crashResult, amenityResult]) => {
          transitBody.innerHTML = renderTransitSafety(coords, subwayResult, crimeResult, crashResult, amenityResult);
          livabilityCoordsData = {subwayResult, crimeResult, crashResult, amenityResult};
          maybeRenderLivabilityScore();
        });
    }
    const floodBody = document.querySelector('#sec-floodzone .body');
    if(floodBody){
      fetchFloodZone(coords)
        .then(value => { floodBody.innerHTML = renderFloodZone(coords, {status:'fulfilled', value}); })
        .catch(reason => { floodBody.innerHTML = renderFloodZone(coords, {status:'rejected', reason}); });
    }
    const sunBody = document.querySelector('#sec-sun .body');
    if(sunBody){
      fetchSunProfile(coords)
        .then(value => { sunBody.innerHTML = renderSunProfile(coords, {status:'fulfilled', value}); })
        .catch(reason => { sunBody.innerHTML = renderSunProfile(coords, {status:'rejected', reason}); });
    }
  }).catch(() => {
    // No coords found in any dataset — render the empty-state for each.
    const transitBody = document.querySelector('#sec-transit .body');
    if(transitBody) transitBody.innerHTML = renderTransitSafety(null);
    renderBlockMap(null);
    const floodBody = document.querySelector('#sec-floodzone .body');
    if(floodBody) floodBody.innerHTML = renderFloodZone(null);
    const sunBody = document.querySelector('#sec-sun .body');
    if(sunBody) sunBody.innerHTML = renderSunProfile(null);
    livabilityCoordsData = 'unavailable';
    maybeRenderLivabilityScore();
  });

  // Fire BBL-dependent sections the moment a BBL is available.
  bblPromise.then(bbl => {
    const exemptionsBody = document.querySelector('#sec-exemptions .body');
    if(exemptionsBody){
      fetchTaxExemptions(bbl)
        .then(value => {
          const result = {status:'fulfilled', value};
          exemptionsBody.innerHTML = renderTaxExemptions(bbl, result);
          document.getElementById('rentStabSlot').innerHTML = renderRentStabBanner(bbl, result);
        })
        .catch(reason => { exemptionsBody.innerHTML = renderTaxExemptions(bbl, {status:'rejected', reason}); });
    }
    const wowBody = document.querySelector('#sec-wow .body');
    if(wowBody){
      fetchWowPortfolio(bbl)
        .then(value => { wowBody.innerHTML = renderWowPortfolio(bbl, {status:'fulfilled', value}, wowUrl); })
        .catch(reason => { wowBody.innerHTML = renderWowPortfolio(bbl, {status:'rejected', reason}, wowUrl); });
    }
  }).catch(() => {
    const exemptionsBody = document.querySelector('#sec-exemptions .body');
    if(exemptionsBody) exemptionsBody.innerHTML = renderTaxExemptions(null);
    const wowBody = document.querySelector('#sec-wow .body');
    if(wowBody) wowBody.innerHTML = `<p class="empty">No BBL (borough-block-lot) was found for this address, so a portfolio lookup wasn't possible. <a href="${wowUrl}" target="_blank" rel="noopener">Search JustFix directly ↗</a></p>`;
  });

  const propertyPromise = bblPromise.then(fetchPropertyFacts).catch(() => null);

  // Grade, red flags, and contacts DO need the full record — wait on all.
  await allDatasetsSettled;
  const property = await propertyPromise;
  let worstLandlordFlag = ''; // set once the contacts lookup finishes, below

  // Everything computed from the datasets together. Runs once they settle, and again
  // after a section's Retry succeeds.
  function refreshSummary(){
    const trendsBody = document.querySelector('#sec-trends .body');
    if(trendsBody){
      try{ trendsBody.innerHTML = renderTrends(resultsByKey); }
      catch(e){ trendsBody.innerHTML = `<p class="empty">Couldn't draw the trend charts for this building.</p>`; }
    }
    const flags = computeRedFlags(resultsByKey);
    document.querySelector('#sec-redflags .body').innerHTML = renderRedFlags(flags, daysOnMarket, resultsByKey);
    addWorstLandlordFlag(worstLandlordFlag);

    const gradeInfo = computeBuildingGrade(resultsByKey, property);
    paintGrade(gradeInfo);
    updateReportNav(resultsByKey, flags);
    foldEmptySections(resultsByKey);
    livabilityGradeData = {gradeInfo, resultsByKey};
    maybeRenderLivabilityScore();

    currentSearch = {houseNumber, street: streetRaw, borough, gradeInfo, resultsByKey};
    paintSaveButtons();
    if(typeof recordRecentSearch === 'function') recordRecentSearch(currentSearch);
    if(typeof renderPeerComparison === 'function') renderPeerComparison(currentSearch);
  }
  retrySection = async ds => {
    await loadDatasetSection(ds);
    if(resultsByKey[ds.key]) refreshSummary();
  };

  // Mount plain-English hover tooltips once per case-file card. Listeners are
  // delegated from the card root, so they keep working after a year-filter
  // change swaps the table markup beneath them — no re-binding needed.
  mountCaseFileTooltips(document.getElementById('sec-violations'));
  mountCaseFileTooltips(document.getElementById('sec-dobComplaints'));

  const facts = propertyFactsText(property);
  const heroFacts = document.getElementById('heroFacts');
  if(heroFacts && facts){ heroFacts.textContent = `· ${facts}`; heroFacts.hidden = false; }
  refreshSummary();
  // The hero "Share" link does the same as the hidden button in .top-links.
  // The hero Save button is handled with saveWatchlistBtn in the resultsEl listener.
  const heroShareBtn = document.getElementById('heroShareBtn');
  if(heroShareBtn){
    heroShareBtn.addEventListener('click', () => document.getElementById('shareReportBtn')?.click(), {once:false});
  }
  const heroScrollBtn = document.getElementById('heroScrollBtn');
  if(heroScrollBtn){
    heroScrollBtn.addEventListener('click', () => {
      document.getElementById('sec-redflags')?.scrollIntoView({behavior: smoothScroll(), block:'start'});
    }, {once:false});
  }

  // Transit/flood/sun/exemptions/portfolio were kicked off early (right after
  // the datasets started loading) so they can render as soon as their source
  // dataset resolves — no need to re-fire them here. Contacts still runs below
  // because it depends on latestRegId, which is only known after every
  // dataset with registrationIdField has settled.
  const contactsBody = document.querySelector('#sec-contacts .body');
  if(!latestRegId){
    contactsBody.innerHTML = '<p class="empty">No HPD registration ID found for this building, so no owner/agent contact could be looked up.</p>';
  } else {
    contactsBody.innerHTML = loadingBlock('Registered Owner / Managing Agent');
    try{
      const {rows, url} = await fetchContactsForRegistration(latestRegId);
      contactsBody.innerHTML = renderContacts(rows) + sourceLinks(CONTACTS.landing, url);
      // Cross-reference against the Worst Landlord Watchlist. Runs after
      // contacts load (not during initial red-flags render) because the
      // list of contacts isn't available until this async fetch resolves.
      const wlMatches = checkWorstLandlordMatches(rows);
      if(wlMatches.length){
        document.getElementById('worstLandlordSlot').innerHTML = renderWorstLandlordBanner(wlMatches);
        // Also prepend a red-flag entry so the "Possible Red Flags" section
        // reflects it — otherwise the two callouts read as if they might be
        // about different things.
        const primary = wlMatches.slice().sort((a,b) => a.worstLandlord.rank - b.worstLandlord.rank)[0];
        worstLandlordFlag = `<li style="margin-bottom:10px;">🚨 <strong>Registered contact ${esc(primary.matchedName)} matches #${primary.worstLandlord.rank} on the ${WORST_LANDLORDS_YEAR} Worst Landlord Watchlist.</strong> <a href="#worstLandlordSlot">See banner ↑</a> · <a href="${WORST_LANDLORDS_URL}" target="_blank" rel="noopener">View source ↗</a></li>`;
        addWorstLandlordFlag(worstLandlordFlag);
      }
    }catch(e){
      contactsBody.innerHTML = errBlock(e.message) + `<div class="src-links"><a href="${CONTACTS.landing}" target="_blank" rel="noopener">Open dataset on NYC Open Data ↗</a></div>`;
    }
  }

  stopFunFactTicker();
  moveEvents.forEach(t => window.removeEventListener(t, moved));
  if(!readerMoved) resultsEl.scrollIntoView?.({block:'start'});
  searchBtn.disabled = false;
  searchBtn.textContent = 'Search public records';
}

// Adds the Worst Landlord match to the red flags list, replacing the "none found" text.
function addWorstLandlordFlag(li){
  const body = document.querySelector('#sec-redflags .body');
  if(!body || !li) return;
  const ul = body.querySelector('ul');
  if(ul) ul.insertAdjacentHTML('afterbegin', li);
  else {
    body.querySelector('.empty')?.remove();
    body.insertAdjacentHTML('beforeend', `<ul style="margin:0; padding-left:22px;">${li}</ul>`);
  }
}

// ---------- Clear list: record types that loaded with nothing on file ----------
// Each would otherwise be a full card that says "none found". A section that failed to load
// has no entry in byKey, so it keeps its own card and is never listed as clear. Permits and
// the registration are listed apart: having none on file isn't good or bad news.
const CLEAR_KEYS = ['violations', 'hpdComplaints', 'bedbugs', 'dobComplaints', 'threeOneOne', 'evictions', 'rodents', 'litigation'];
const NEUTRAL_KEYS = ['registrations', 'dobNow', 'permits'];
function foldEmptySections(byKey){
  const card = document.getElementById('sec-clear');
  if(!card) return;
  const empty = ds => !!byKey[ds.key] && !byKey[ds.key].rows.length;
  DATASETS.forEach(ds => {
    const section = document.getElementById(`sec-${ds.key}`);
    if(section) section.hidden = empty(ds) && (CLEAR_KEYS.includes(ds.key) || NEUTRAL_KEYS.includes(ds.key));
  });
  const clear = DATASETS.filter(ds => CLEAR_KEYS.includes(ds.key) && empty(ds));
  const neutral = DATASETS.filter(ds => NEUTRAL_KEYS.includes(ds.key) && empty(ds));
  const matched = Object.values(byKey).some(d => d.rows.length);
  // "All Clear" over a building with other problems, or one with a failed section, would mislead.
  const title = !matched || !clear.length ? 'Nothing on File' : clear.length === CLEAR_KEYS.length ? 'All Clear' : 'Clear on These';
  const source = ds => `<a href="${esc(ds.landing)}" target="_blank" rel="noopener" aria-label="${esc(ds.label)} on NYC Open Data">Source ↗</a>`;
  card.hidden = !clear.length && !neutral.length;
  // With no record of any kind, a misspelled address is as likely as a clean building.
  card.innerHTML = `${cardHead(matched ? '✅' : '🔍', 3, `<div class="section-title"><h2>${title}</h2></div>`)}
    <div class="body">
      ${matched ? (clear.length ? '<p class="hint">City records loaded and show none of these at this address:</p>' : '')
        : '<p class="err">No city records matched this address, which can also mean it is spelled differently in the city data. Check the address before you read this as good news.</p>'}
      ${clear.length ? `<ul class="clear-list${matched ? '' : ' unmatched'}">${clear.map(ds => `<li><span>${esc(ds.label)}</span>${source(ds)}</li>`).join('')}</ul>` : ''}
      ${neutral.length ? `<p class="hint">Also nothing on file: ${neutral.map(ds => `${esc(ds.label)} (${source(ds)})`).join(', ')}.</p>` : ''}
    </div>`;
}

// Paints the grade everywhere the report shows it: badge, hero line and ring.
function paintGrade(gradeInfo){
  const {grade} = gradeInfo;
  const gradeClass = 'grade-' + (grade || 'none');
  const gradeBadgeSlot = document.getElementById('gradeBadgeSlot');
  gradeBadgeSlot.innerHTML = renderGradeBadge(gradeInfo);
  if(grade === 'A' && isFullGrade(gradeInfo)) fireConfetti(gradeBadgeSlot.querySelector('.grade-badge'));

  document.getElementById('heroGradeLine').innerHTML = grade
    ? `Rating <b class="${gradeClass}">${esc(grade)}</b> · ${gradeInfo.score}/100${gradeInfo.missing.length ? ' (incomplete)' : ''}`
    : 'Not enough data to rate';

  const gradeCanvas = document.getElementById('gradeCanvas');
  const letter = document.getElementById('gradeCanvasLetter');
  letter.textContent = grade || '?';
  letter.className = 'letter-huge ' + gradeClass;
  document.getElementById('gradeCanvasScore').textContent = gradeInfo.score ?? '–';
  document.getElementById('gradeDisc').className = 'grade-disc score-gauge ' + gradeClass;
  document.getElementById('gradeCanvasRing').innerHTML = scoreRingSvg(gradeInfo.score || 0, 220, 14, '');
  document.getElementById('gradeCanvasBlurb').textContent = gradeBlurb(gradeInfo);
  document.getElementById('gradeCanvasReasons').innerHTML = renderGradeReasons(gradeInfo);
  gradeCanvas.style.display = '';
  // trigger the fade-up reveal immediately since it's above-the-fold
  requestAnimationFrame(() => gradeCanvas.classList.add('in'));
}

// ---------- Section links: a row of chips that stays under the tabs in a report ----------
const REPORT_NAV = [
  ['gradeCanvas', 'Grade'], ['sec-redflags', 'Red flags'], ['sec-trends', 'Trends'],
  ['sec-violations', 'Violations'], ['sec-hpdComplaints', 'Complaints'], ['sec-litigation', 'Court cases'],
  ['sec-dobNow', 'Construction'], ['sec-contacts', 'Owner'], ['sec-blockmap', 'Block map'],
  ['sec-transit', 'Transit and safety'], ['sec-exemptions', 'Rent stabilization'], ['sec-floodzone', 'Flood zone']
];
function reportNavHtml(){
  return `<nav class="report-nav" aria-label="Report sections">${REPORT_NAV.map(([id, label]) =>
    `<a href="#${id}" data-nav="${id}">${label}<span class="rn-count"></span></a>`).join('')}</nav>`;
}
function updateReportNav(byKey, flags){
  const rowsOf = k => (byKey[k] && byKey[k].rows) || [];
  const counts = {
    'sec-redflags': flags.length,
    'sec-violations': rowsOf('violations').filter(r => r.violationstatus === 'Open').length,
    'sec-litigation': rowsOf('litigation').filter(isOpenCase).length
  };
  Object.entries(counts).forEach(([id, n]) => {
    const el = document.querySelector(`.report-nav [data-nav="${id}"] .rn-count`);
    if(el) el.textContent = n || '';
  });
}
const smoothScroll = () => window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
// Handled here rather than by the #hash, which would replace the report's own address.
resultsEl.addEventListener('click', e => {
  const link = e.target.closest('a[href^="#sec-"], .report-nav a');
  let target = link && document.getElementById(link.getAttribute('href').slice(1));
  if(!target) return;
  e.preventDefault();
  if(target.hidden) target = document.getElementById('sec-clear'); // folded: nothing on file
  target.scrollIntoView?.({behavior: smoothScroll(), block:'start'});
});

// ---------- Input wiring ----------
// The box at the top takes a listing link or an address and fills the house number, street
// and borough fields, which stay folded unless one is missing. appliedInput is the text those
// fields already reflect, so a correction typed into them is not overwritten on search.
let appliedInput = '';
function applyInput(){
  const val = ueInput.value.trim();
  if(!val || val === appliedInput) return true;
  appliedInput = val;
  const guess = parseInput(val);
  document.getElementById('houseNumber').value = guess.houseNumber;
  document.getElementById('streetName').value = guess.street;
  document.getElementById('borough').value = guess.borough;
  const found = guess.houseNumber && guess.street;
  const complete = found && guess.borough;
  guessBanner.textContent = complete ? `Address: ${guess.houseNumber} ${guess.street}, ${BORO_NAMES[guess.borough]}. Not right? Edit it below.`
    : found ? 'Which borough is it in? Pick one below.'
    : "Couldn't find an address in that. Fill in the fields below.";
  guessBanner.classList.add('show');
  if(!complete) addrDetails.open = true;
  return found;
}
function submitSearch(){
  if(applyInput()){ runSearch(); return; }
  formError(document.getElementById('houseNumber'), 'Enter the house number and street.');
}
ueInput.addEventListener('change', applyInput);
searchBtn.addEventListener('click', submitSearch);

// ---------- Shareable report links ----------
function reportQuery(houseNumber, street, borough){
  return new URLSearchParams({a: houseNumber, s: street, b: borough}).toString();
}
function reportShareUrl(search){
  return `${location.origin}${location.pathname}?${reportQuery(search.houseNumber, search.street, search.borough)}`;
}
// Phones get the native share sheet (Messages, WhatsApp...); desktops copy the
// link. Both share buttons show the result, since the hero one is the visible one.
function reportIsSaved(search){
  const id = watchlistId(search.houseNumber, search.street, search.borough);
  return loadWatchlist().some(x => x.id === id);
}
// The visible Save button is the hero one, so it has to show the result itself. Once
// the building is saved, the button opens the Watchlist.
function paintSaveButtons(){
  if(!currentSearch) return;
  const saved = reportIsSaved(currentSearch);
  ['heroSaveBtn', 'saveWatchlistBtn'].forEach(id => {
    const b = document.getElementById(id);
    if(!b) return;
    b.disabled = false;
    b.removeAttribute('title');
    b.textContent = saved ? '✓ Saved · View Watchlist' : 'Save to Watchlist';
  });
}
async function shareReport(url){
  const btns = ['heroShareBtn', 'shareReportBtn'].map(id => document.getElementById(id)).filter(Boolean);
  const flash = text => btns.forEach(b => {
    if(!b.dataset.label) b.dataset.label = b.innerHTML;
    b.textContent = text;
    clearTimeout(b._flashTimer);
    b._flashTimer = setTimeout(() => { b.innerHTML = b.dataset.label; }, 1800);
  });
  const touch = window.matchMedia && window.matchMedia('(pointer: coarse)').matches;
  if(touch && navigator.share){
    try{ await navigator.share({title: document.title, url}); return; }
    catch(e){ if(e && e.name === 'AbortError') return; }
  }
  try{
    await navigator.clipboard.writeText(url);
    flash('Link copied');
  }catch(_){
    window.prompt('Copy this shareable link:', url);
  }
}

// Auto-run search from URL params. Enables shareable report links —
// ?a=123&s=West+45+Street&b=MANHATTAN populates the form and kicks off the
// search on load. Ignored if the borough doesn't match a valid option, so a
// malformed link falls back to a normal empty landing page.
(function autoRunFromUrl(){
  // Scripts after this one add the tab and search handlers, and may still be downloading,
  // so everything here waits for DOMContentLoaded, which fires once they have all run.
  const whenReady = fn => {
    if(document.readyState === 'complete') setTimeout(fn, 0);
    else document.addEventListener('DOMContentLoaded', () => setTimeout(fn, 0), {once:true});
  };
  const p = new URLSearchParams(location.search);
  // ?tab=<name> (any tab, e.g. scout, affordable, planner) switches to that tab
  // on load, so a URL can land you on any part of the app, not just Check.
  // It clicks the tab button rather than calling switchTab(), so tabs that load
  // their data on first click (Scout, Affordable) start too.
  const tab = p.get('tab');
  const tabBtn = tab && /^[a-z]+$/.test(tab) && document.querySelector(`.tab-btn[data-tab="${tab}"]`);
  if(tabBtn) whenReady(() => tabBtn.click());
  // ?nearby=<address> — populates and runs What's Nearby search on load.
  const nearby = p.get('nearby');
  if(nearby){
    whenReady(() => {
      switchTab('nearby');
      const inp = document.getElementById('nearbyInput');
      if(inp){ inp.value = nearby; setTimeout(() => document.getElementById('nearbyGoBtn')?.click(), 50); }
    });
  }
  // ?a=&s=&b= — the existing shareable building-report deep link.
  const a = p.get('a'), s = p.get('s'), b = p.get('b');
  if(!a || !s || !b) return;
  const boroSelect = document.getElementById('borough');
  const boroValid = Array.from(boroSelect.options).some(o => o.value === b);
  if(!boroValid) return;
  document.getElementById('houseNumber').value = a;
  document.getElementById('streetName').value = s;
  boroSelect.value = b;
  whenReady(runSearch);
})();
document.getElementById('clearBtn').addEventListener('click', () => {
  ueInput.value=''; document.getElementById('houseNumber').value='';
  document.getElementById('streetName').value=''; document.getElementById('borough').value='';
  document.getElementById('daysOnMarket').value='';
  appliedInput = ''; addrDetails.open = false;
  guessBanner.classList.remove('show');
  resultsEl.classList.remove('show'); resultsEl.innerHTML='';
  try{ history.replaceState(null, '', location.pathname); }catch(_){}
  document.title = DEFAULT_TITLE;
});
// Enter on a highlighted suggestion picks it (nearby.js) instead of searching.
ueInput.addEventListener('keydown', e => {
  if(e.key !== 'Enter' || ueInput.getAttribute('aria-activedescendant')) return;
  ueInput.blur(); // closes the suggestions
  submitSearch();
});

// ---------- Stat-card drill-down: click a stat to filter the table rows below it ----------
function applyStatFilter(card){
  const scope = card.dataset.scope;
  const attr = card.dataset.attr;   // e.g. "status", "class", "category" — matches tr[data-*]
  const value = card.dataset.value;
  const section = document.getElementById(`sec-${scope}`);
  if(!section) return;

  section.querySelectorAll('tr.detail-row').forEach(tr => tr.remove());
  section.querySelectorAll('tr.expandable.open').forEach(tr => tr.classList.remove('open'));

  const rows = Array.from(section.querySelectorAll('table tbody tr:not(.detail-row)'));
  let visible = rows.length;
  if(attr){
    visible = 0;
    rows.forEach(tr => {
      const match = tr.dataset[attr] === value;
      tr.style.display = match ? '' : 'none';
      if(match) visible++;
    });
  } else {
    rows.forEach(tr => { tr.style.display = ''; });
  }

  const grid = card.closest('.summary-grid');
  if(grid) grid.querySelectorAll('.stat.clickable').forEach(s => { s.classList.remove('active'); s.setAttribute('aria-pressed', 'false'); });
  card.classList.add('active');
  card.setAttribute('aria-pressed', 'true');

  const details = section.querySelector('details');
  if(details) details.open = true;

  const table = section.querySelector('table');
  let note = section.querySelector('.filter-note');
  if(attr && table){
    if(!note){
      note = document.createElement('div');
      note.className = 'filter-note';
      note.setAttribute('role', 'status'); // read out the new row count
      table.parentNode.insertBefore(note, table);
    }
    const label = card.querySelector('.l').textContent;
    note.innerHTML = `Showing ${visible} of ${rows.length} matching “${esc(label)}”.<a href="#" class="clear-filter">Clear filter ✕</a>`;
  } else if(note){
    note.remove();
  }
  if(table) table.scrollIntoView({behavior:'smooth', block:'nearest'});
}

// Expand/collapse a DOB complaint row into a detail panel with the full record.
async function toggleDobDetail(row){
  const next = row.nextElementSibling;
  if(next && next.classList.contains('detail-row')){
    next.remove();
    row.classList.remove('open');
    row.setAttribute('aria-expanded', 'false');
    return;
  }
  row.parentNode.querySelectorAll('tr.detail-row').forEach(tr => tr.remove());
  row.parentNode.querySelectorAll('tr.expandable.open').forEach(tr => { tr.classList.remove('open'); tr.setAttribute('aria-expanded', 'false'); });

  const r = dobComplaintRows[Number(row.dataset.idx)];
  if(!r) return;
  row.classList.add('open');
  row.setAttribute('aria-expanded', 'true');
  const placeholder = document.createElement('tr');
  placeholder.className = 'detail-row';
  placeholder.innerHTML = `<td colspan="4" class="muted">Loading complaint detail…</td>`;
  row.after(placeholder);

  const codes = await getDispositionCodes();
  if(!row.classList.contains('open')) return; // collapsed again while loading
  placeholder.outerHTML = dobDetailRowHtml(r, codes[r.disposition_code]);
}

resultsEl.addEventListener('click', e => {
  const livCat = e.target.closest('.livability-cat');
  if(livCat){
    toggleLivabilityCat(livCat);
    return;
  }
  const retryBtn = e.target.closest('[data-retry-key]');
  if(retryBtn){
    const ds = DATASETS.find(d => d.key === retryBtn.dataset.retryKey);
    if(ds && retrySection) retrySection(ds);
    return;
  }
  const saveBtn = e.target.closest('#heroSaveBtn, #saveWatchlistBtn');
  if(saveBtn){
    if(!currentSearch) return;
    if(reportIsSaved(currentSearch)){ switchTab('watchlist'); window.scrollTo?.(0, 0); return; }
    try{ addToWatchlist(currentSearch); }
    catch(err){ // storage full or blocked by the browser
      console.warn('Watchlist save failed', err);
      saveBtn.textContent = "Couldn't save, try again";
      return;
    }
    paintSaveButtons();
    return;
  }
  const shareBtn = e.target.closest('#shareReportBtn');
  if(shareBtn){
    if(!currentSearch) return;
    shareReport(reportShareUrl(currentSearch));
    return;
  }
  const printBtn = e.target.closest('#printReportBtn');
  if(printBtn){ window.print(); return; }
  const clearLink = e.target.closest('.clear-filter');
  if(clearLink){
    e.preventDefault();
    const section = clearLink.closest('.card');
    const totalCard = section && section.querySelector('.stat.clickable');
    if(totalCard) applyStatFilter(totalCard);
    return;
  }
  const card = e.target.closest('.stat.clickable');
  if(card){ applyStatFilter(card); return; }

  const row = e.target.closest('tr.expandable');
  if(row) toggleDobDetail(row);
});
resultsEl.addEventListener('keydown', e => {
  if((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('clickable')){
    e.preventDefault();
    applyStatFilter(e.target);
    return;
  }
  if((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('livability-cat')){
    e.preventDefault();
    toggleLivabilityCat(e.target);
    return;
  }
  // DOB complaint rows open their detail row from the keyboard too.
  if((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('tr.expandable')){
    e.preventDefault();
    toggleDobDetail(e.target);
  }
});
function toggleLivabilityCat(el){
  const open = el.classList.toggle('expanded');
  el.setAttribute('aria-expanded', open ? 'true' : 'false');
}
// Single delegated handler for every renderFilterableSection's year dropdown —
// rebuilds that section's stats/table from the cached full row set filtered to
// the chosen year, using whichever {dateField, buildOpts} it registered at
// render time. Re-derives from the full cache every time (never from whatever's
// already on screen), so flipping from "2020 onward" back to "2015 onward"
// correctly brings the earlier rows back.
resultsEl.addEventListener('change', e => {
  if(e.target.id === 'globalYearFilter'){
    const v = e.target.value;
    applyGlobalYearFilter(v === '' ? null : parseInt(v));
    return;
  }
  // Case File year filters: replace only the section's "dynamic" zone, re-derived from the
  // full cached rows, so moving back to an earlier year brings the older rows back.
  const caseFile = {
    violationYearFilter: ['violations', 'violationsCfDynamic', violationsCfDynamicHtml, r => r.novissueddate || r.inspectiondate],
    dobYearFilter: ['dobComplaints', 'dobCfDynamic', dobComplaintsCfDynamicHtml, r => r.date_entered]
  }[e.target.id];
  if(caseFile){
    const [key, slotId, html, dateOf] = caseFile;
    const from = parseInt(e.target.value);
    const slot = document.getElementById(slotId);
    if(isNaN(from) || !slot) return;
    slot.innerHTML = html((datasetRowsCache[key] || []).filter(r => { const y = getYear(dateOf(r)); return y === null || y >= from; }));
    return;
  }
  const sel = e.target.closest('select[data-year-scope]');
  if(!sel) return;
  const scope = sel.dataset.yearScope;
  const rebuild = sectionRebuilders[scope];
  if(!rebuild) return;
  const selectedYear = parseInt(sel.value);
  if(isNaN(selectedYear)) return;
  const allRows = datasetRowsCache[scope] || [];
  const filtered = allRows.filter(r => {
    const y = getYear(r[rebuild.dateField]);
    return y === null || y >= selectedYear;
  });
  const dynamic = document.getElementById(`${scope}Dynamic`);
  if(dynamic) dynamic.innerHTML = renderSection(filtered, rebuild.buildOpts(filtered));
});
