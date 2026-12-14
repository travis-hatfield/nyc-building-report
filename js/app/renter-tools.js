// Renter Tools: commute anchor, affordability calculator, lease scanner, document checklist, Know Your Rights.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Commute anchor (stored per user, shown as a chip on every report) ----------
// Reuses geocodeAddress() from the What's Nearby tab. Stored in localStorage with
// {address, displayName, lat, lon, savedAt} — we geocode once at save time so the
// per-report distance render is instant (no network hop per building search).
const COMMUTE_KEY = 'nycAptCommuteAnchor';
function loadCommuteAnchor(){
  try{ return JSON.parse(localStorage.getItem(COMMUTE_KEY)) || null; }
  catch(e){ return null; }
}
function persistCommuteAnchor(anchor){
  if(anchor) localStorage.setItem(COMMUTE_KEY, JSON.stringify(anchor));
  else localStorage.removeItem(COMMUTE_KEY);
  renderCommuteCurrent();
  // The Watchlist commute column and chart depend on the anchor.
  if(document.getElementById('tab-watchlist')?.classList.contains('active')) renderWatchlistPanel();
  if(fbUser) pushToCloud();
}
function renderCommuteCurrent(){
  const el = document.getElementById('commuteCurrent');
  if(!el) return;
  const anchor = loadCommuteAnchor();
  if(anchor){
    el.classList.add('set');
    el.innerHTML = `
        <div class="cc-label">Currently saved</div>
        <div class="cc-addr">${esc(anchor.displayName || anchor.address)}</div>
      `;
  } else {
    el.classList.remove('set');
    el.innerHTML = '';
  }
}
async function saveCommuteAnchor(){
  const input = document.getElementById('commuteInput');
  const status = document.getElementById('commuteStatus');
  const raw = input.value.trim();
  if(!raw){ status.innerHTML = '<span class="err">Enter an address first.</span>'; return; }
  status.innerHTML = '<span class="loading"><span class="spinner"></span> Looking up address…</span>';
  try{
    // Nudge the geocoder toward an NYC-area match when the user typed something
    // ambiguous like a bare place name ("Times Square") without a state.
    const q = /new york|nyc|manhattan|brooklyn|queens|bronx|staten/i.test(raw) ? raw : `${raw}, New York, NY`;
    const hit = await geocodeAddress(q);
    persistCommuteAnchor({
      address: raw,
      displayName: hit.displayName,
      lat: hit.lat,
      lon: hit.lon,
      savedAt: new Date().toISOString()
    });
    input.value = '';
    status.innerHTML = `<span style="color:var(--good);">✅ Saved: ${esc(hit.displayName.split(',').slice(0,3).join(','))}</span>`;
  }catch(e){
    status.innerHTML = `<span class="err">⚠ ${esc(e.message || 'Address not found')}. Try adding the borough or ZIP.</span>`;
  }
}
function renderCommuteChip(buildingCoords){
  const slot = document.getElementById('commuteChipSlot');
  if(!slot) return;
  slot.innerHTML = '';
  const anchor = loadCommuteAnchor();
  if(!anchor || !buildingCoords) return;
  const miles = haversineMiles(buildingCoords.lat, buildingCoords.lon, anchor.lat, anchor.lon);
  const dirUrl = commuteDirectionsUrl(buildingCoords, anchor);
  const label = commuteAnchorLabel(anchor);
  const chip = (inner, title) => `<a class="commute-chip" href="${esc(dirUrl)}" target="_blank" rel="noopener" title="${esc(title)}">${inner} to ${esc(label)} ↗</a>`;
  slot.innerHTML = chip(`<span class="cc-miles">${miles.toFixed(1)} mi</span>`, `Google Maps transit directions to ${label}`);
  commuteEstimateFor(buildingCoords).then(est => {
    if(!est || !slot.isConnected) return; // a newer report replaced this one
    const how = est.mode === 'walk' ? 'walking' : `${est.from} to ${est.to}${est.transfer ? ', one transfer' : ''}`;
    slot.innerHTML = chip(`<span class="cc-miles">${commuteSummaryHtml(est)}</span>`,
      `Estimated door to door (${how}). Open Google Maps for the real trip.`);
  });
}
document.getElementById('commuteSaveBtn').addEventListener('click', saveCommuteAnchor);
document.getElementById('commuteInput').addEventListener('keydown', e => { if(e.key==='Enter') saveCommuteAnchor(); });
document.getElementById('commuteClearBtn').addEventListener('click', () => {
  persistCommuteAnchor(null);
  document.getElementById('commuteInput').value = '';
  document.getElementById('commuteStatus').innerHTML = '';
});
renderCommuteCurrent();

// ---------- Renter Tools: affordability calculator, lease scanner, checklist, rights ----------
function fmtMoney(n){
  return '$' + Math.round(n).toLocaleString('en-US');
}

// Move-in costs as one stacked bar, so a broker fee's share is obvious at a glance.
function moveInBar(parts){
  const items = parts.filter(p => p.n > 0);
  const sum = items.reduce((t, p) => t + p.n, 0);
  if(!sum) return '';
  return `<div class="tr-split calc-bar" role="img" aria-label="${items.map(p => `${p.label} ${fmtMoney(p.n)}`).join(', ')}">
      ${items.map(p => `<span style="width:${p.n / sum * 100}%;background:${p.color}" title="${esc(p.label)}: ${fmtMoney(p.n)}"></span>`).join('')}
    </div>
    <div class="tr-legend">${items.map(p => `<span><i style="background:${p.color}"></i>${esc(p.label)} <b>${p.n / sum < 0.005 ? '<1' : Math.round(p.n / sum * 100)}%</b></span>`).join('')}</div>`;
}

const calcRunBtn = document.getElementById('calcRunBtn');
const calcResultEl = document.getElementById('calcResult');
calcRunBtn.addEventListener('click', () => {
  // Math.max(0, ...) on every one of these: the <input min="0"> attribute only
  // blocks the spinner arrows, not a manually typed "-500" — without the guard
  // a negative income would flip the affordability ratio's sign and show
  // "Comfortable" for what's actually nonsense input.
  const rent = Math.max(0, Number(document.getElementById('calcRent').value) || 0);
  const income = Math.max(0, Number(document.getElementById('calcIncome').value) || 0);
  const deposit = document.getElementById('calcDeposit').value === ''
    ? rent // NY law: security deposit can't exceed one month's rent, so default to a sane guess
    : Math.max(0, Number(document.getElementById('calcDeposit').value) || 0);
  const feeType = document.getElementById('calcBrokerFeeType').value;
  const feeValue = Math.max(0, Number(document.getElementById('calcBrokerFeeValue').value) || 0);
  const applicants = Math.max(1, Number(document.getElementById('calcAppFee').value) || 1);

  if(rent <= 0){
    calcResultEl.innerHTML = `<p class="err">Enter a monthly rent to calculate.</p>`;
    return;
  }

  let brokerFee = 0;
  if(feeType === 'percent') brokerFee = rent * 12 * (feeValue / 100);
  else if(feeType === 'flat') brokerFee = feeValue;

  const appFeeCapPerPerson = 20; // NYS caps most rental application fees at $20
  const appFees = appFeeCapPerPerson * applicants;
  const firstMonth = rent;
  const total = firstMonth + deposit + brokerFee + appFees;

  const flags = [];
  if(deposit > rent){
    flags.push(`This deposit (${fmtMoney(deposit)}) is more than one month's rent (${fmtMoney(rent)}). Under NY's Housing Stability and Tenant Protection Act of 2019, security deposits statewide are capped at one month's rent — worth confirming with the landlord.`);
  }

  if(brokerFee > 0){
    flags.push(`Since June 2025, NYC's FARE Act bars landlords and their brokers from charging tenants a broker fee when the broker was hired by the landlord (most listing agents). You should only pay one if you hired the broker yourself.`);
  }

  let ratioHtml = '';
  if(income > 0){
    const ratio = (rent * 12) / income;
    const pct = Math.round(ratio * 100);
    const tone = ratio <= 0.30 ? 'good' : ratio <= 0.40 ? 'warn' : 'bad';
    const label = ratio <= 0.30 ? 'Comfortable' : ratio <= 0.40 ? 'Tight' : 'Stretched';
    const need40 = rent * 40, need80 = rent * 80;
    const qualifies = income >= need40;
    // Gauge from 0% to 60% of income on rent, with the 30% and 40% marks.
    const gaugePos = Math.min(100, pct / 60 * 100);
    ratioHtml = `<div class="calc-gauge" role="img" aria-label="Rent is ${pct}% of gross income">
        <div class="calc-gauge-track"><span class="calc-gauge-marker" style="left:${gaugePos}%"></span></div>
        <div class="calc-gauge-ticks"><span style="left:0">0%</span><span style="left:50%">30%</span><span style="left:66.7%">40%</span><span style="left:100%">60%+</span></div>
      </div>
      <div class="calc-ratio ${tone}">${label}: rent is ${pct}% of gross income</div>
      <div class="calc-line"><span>40× rule (income needed to qualify alone)</span><span class="amt ${qualifies ? 'calc-ok' : 'calc-short'}">${fmtMoney(need40)} ${qualifies ? '✓' : `(short ${fmtMoney(need40 - income)})`}</span></div>
      ${qualifies ? '' : `<div class="calc-line"><span>Guarantor income usually needed (80×)</span><span class="amt">${fmtMoney(need80)}</span></div>`}
        <p class="hint" style="margin-top:8px;">The common guideline is to keep rent at or under 30% of gross income. Many NYC landlords also require annual income of 40× the monthly rent (or a guarantor at ~80×) to approve an application — check the listing.</p>`;
  }

  calcResultEl.innerHTML = `
      <div class="calc-total">
        <div class="n">${fmtMoney(total)}</div>
        <div class="l">Estimated total to move in</div>
      </div>
      ${moveInBar([
        {label:"First month", n:firstMonth, color:'var(--line-blue)'},
        {label:'Deposit', n:deposit, color:'var(--line-green)'},
        {label:'Broker fee', n:brokerFee, color:'var(--line-orange)'},
        {label:'Application', n:appFees, color:'var(--line-purple)'}
      ])}
      <div class="calc-line"><span>First month's rent</span><span class="amt">${fmtMoney(firstMonth)}</span></div>
      <div class="calc-line"><span>Security deposit</span><span class="amt">${fmtMoney(deposit)}</span></div>
      <div class="calc-line"><span>Broker fee</span><span class="amt">${fmtMoney(brokerFee)}</span></div>
      <div class="calc-line"><span>Application fee${applicants>1?` (${applicants} applicants × $${appFeeCapPerPerson})`:''}</span><span class="amt">${fmtMoney(appFees)}</span></div>
      ${ratioHtml}
      ${flags.map(f => `<div class="calc-flag"><span class="ico">⚠️</span><span>${esc(f)}</span></div>`).join('')}
      <p class="hint" style="margin-top:12px;">Estimate only — actual move-in costs vary by building. Application fees above $20/applicant, deposits above one month's rent, or broker fees charged to you for a listing the landlord's own broker posted are all worth double-checking against current NYC/NY State tenant law.</p>
    `;
});

const leaseScanBtn = document.getElementById('leaseScanBtn');
const leaseClearBtn = document.getElementById('leaseClearBtn');
const leaseTextEl = document.getElementById('leaseText');
const leaseResultEl = document.getElementById('leaseResult');

// [pattern(s) to match, severity, title, explanation] — keyword-matched, not exhaustive.
// Severity is "worth asking about" (medium) vs. "worth verifying against the law before
// signing" (high) — never a claim that the clause is definitely illegal or unenforceable.
const LEASE_FLAG_PATTERNS = [
  { test:/non-?refundable/i, severity:'high', title:'"Non-refundable" fee or deposit',
    explain:'Security deposits in NY must be refundable (minus lawful deductions) and returned within 14 days of move-out with an itemized list of any deductions. A fee labeled "non-refundable" may be an attempt to relabel part of the deposit — worth clarifying what this charge actually is.' },
  { test:/waive[s]?\s+(the\s+)?(right|claim)/i, severity:'high', title:'Tenant "waives" a right',
    explain:'Many tenant protections (habitability, retaliation protection, etc.) can\'t be legally waived by lease language, regardless of what the lease says. Worth confirming which right this refers to.' },
  { test:/as-?is\s+condition|accepts?\s+the\s+(apartment|unit|premises)\s+as-?is/i, severity:'medium', title:'"As-is" condition clause',
    explain:'Even with an "as-is" clause, landlords are still legally required to maintain a habitable apartment (the "warranty of habitability") — heat, hot water, working locks, no serious pest or safety issues.' },
  { test:/change\s+the\s+locks|remove\s+(the\s+)?tenant.{0,20}belongings|self-?help\s+eviction/i, severity:'high', title:'Landlord may change locks / remove belongings',
    explain:'"Self-help" evictions — changing locks, removing belongings, or shutting off utilities to force a tenant out without a court order — are illegal in NY regardless of lease terms. Evictions must go through housing court.' },
  { test:/credit\s+(check|report)\s+fee|application\s+fee/i, severity:'medium', title:'Application / credit check fee',
    explain:'NY State caps most rental application fees (including credit/background checks) at $20 per applicant, or the landlord\'s actual cost if lower. Worth checking the amount being charged.' },
  { test:/no\s+pets?\s+(under\s+any\s+circumstances|whatsoever|permitted)/i, severity:'medium', title:'Absolute no-pets clause',
    explain:'A blanket no-pets clause generally doesn\'t override separate legal requirements to accommodate service animals or emotional support animals under fair housing law.' },
  { test:/automatically?\s+renew|evergreen\s+clause/i, severity:'medium', title:'Automatic lease renewal',
    explain:'Check the notice window required to opt out before it renews — missing a short window can lock you in for another term.' },
  { test:/sublet(ting)?\s+(is\s+)?(strictly\s+)?prohibited|no\s+subletting\s+under\s+any/i, severity:'medium', title:'Outright sublet ban',
    explain:'NY Real Property Law gives tenants in buildings with 4+ units some statutory right to request permission to sublet, subject to the landlord\'s reasonable consent — an absolute ban may not be fully enforceable.' },
  { test:/tenant\s+(is\s+)?responsible\s+for\s+all\s+repairs|no\s+repairs?\s+by\s+(the\s+)?landlord/i, severity:'high', title:'Tenant responsible for all repairs',
    explain:'The warranty of habitability generally can\'t be shifted entirely onto the tenant — landlords remain responsible for keeping the unit livable regardless of lease language assigning "all" repairs to the tenant.' },
  { test:/waives?\s+(the\s+)?right\s+to\s+a\s+jury\s+trial/i, severity:'medium', title:'Waives right to a jury trial',
    explain:'Common in NYC leases and generally enforceable, but worth knowing it\'s there — it affects how a future dispute with the landlord would be resolved.' },
  { test:/joint\s+and\s+several(ly)?\s+liab/i, severity:'medium', title:'Joint and several liability',
    explain:'If you have roommates, this typically means each of you can be held responsible for the full rent if another roommate doesn\'t pay — not illegal, but worth knowing before signing with roommates.' },
  { test:/attorney.{0,15}fees?.{0,40}(landlord|owner)/i, severity:'medium', title:'One-sided attorney fees clause',
    explain:'If the lease lets the landlord recover attorney fees in a dispute but doesn\'t give the tenant the same right, that asymmetry is worth noting — some NYC leases are required to make this reciprocal.' }
];

function scanLease(text){
  const flags = [];
  LEASE_FLAG_PATTERNS.forEach(p => {
    const match = text.match(p.test);
    if(match){
      const idx = match.index;
      const start = Math.max(0, idx - 60);
      const end = Math.min(text.length, idx + match[0].length + 60);
      const quote = (start>0?'…':'') + text.slice(start, end).trim().replace(/\s+/g,' ') + (end<text.length?'…':'');
      flags.push({...p, quote});
    }
  });
  return flags;
}

leaseScanBtn.addEventListener('click', () => {
  const text = leaseTextEl.value || '';
  if(!text.trim()){
    leaseResultEl.innerHTML = `<p class="err">Paste some lease text first.</p>`;
    return;
  }
  const flags = scanLease(text);
  if(!flags.length){
    leaseResultEl.innerHTML = `<p class="empty">No patterns from our checklist matched. This isn't a clean bill of health — the scanner only catches known patterns — but nothing obvious jumped out.</p>`;
    return;
  }
  const high = flags.filter(f=>f.severity==='high').length;
  leaseResultEl.innerHTML = `
      <p class="hint" style="margin-bottom:10px;">${flags.length} clause${flags.length===1?'':'s'} worth a closer look${high?`, including ${high} worth verifying against current law before you sign`:''}.</p>
      ${flags.map(f => `
        <div class="lease-flag ${f.severity}">
          <div class="lf-title"><span class="lf-sev">${f.severity === 'high' ? 'Verify before signing' : 'Worth asking about'}</span> ${esc(f.title)}</div>
          <div class="lf-body">${esc(f.explain)}</div>
          <span class="lf-quote">${esc(f.quote)}</span>
        </div>`).join('')}
    `;
});
leaseClearBtn.addEventListener('click', () => {
  leaseTextEl.value = '';
  leaseResultEl.innerHTML = '';
});

// ---------- Document checklist (persists checked state locally) ----------
const DOC_CHECKLIST_ITEMS = [
  {id:'id', title:'Photo ID', note:'Driver\'s license, state ID, or passport for every adult applicant.'},
  {id:'income', title:'Proof of income', note:'2–3 recent pay stubs, an offer letter, or 2 years of tax returns if self-employed.'},
  {id:'employer', title:'Employer verification letter', note:'Confirms your position, salary, and start date — some buildings require this in addition to pay stubs.'},
  {id:'bank', title:'Bank statements', note:'Usually the last 2–3 months, especially if income is variable or you\'re self-employed.'},
  {id:'credit', title:'Credit report authorization', note:'Landlords typically run this themselves — the fee is capped at $20/applicant in NY. Some buildings accept a report you already have.'},
  {id:'reference', title:'Previous landlord reference', note:'Name and contact info, or a reference letter if you have one.'},
  {id:'guarantor', title:'Guarantor documents (if needed)', note:'If your income doesn\'t meet the building\'s requirement (commonly ~40× monthly rent), a guarantor\'s ID + proof of income (commonly ~80×) may be required.'},
  {id:'funds', title:'Funds ready for move-in', note:'First month\'s rent, security deposit (legally capped at one month\'s rent), and any broker fee — see the calculator above.'},
  {id:'appfee', title:'Application fee', note:'Bring a card or check — capped at $20 per applicant under NY law.'}
];
const CHECKLIST_STATE_KEY = 'nycAptChecklistState';
function loadChecklistState(){
  try{ return JSON.parse(localStorage.getItem(CHECKLIST_STATE_KEY)) || {}; }
  catch(e){ return {}; }
}
function renderChecklist(){
  const state = loadChecklistState();
  const list = document.getElementById('docChecklist');
  list.innerHTML = DOC_CHECKLIST_ITEMS.map(item => `
      <li class="${state[item.id] ? 'checked' : ''}" data-id="${item.id}">
        <input type="checkbox" ${state[item.id] ? 'checked' : ''}>
        <div>
          <div class="ci-title">${esc(item.title)}</div>
          <div class="ci-note">${esc(item.note)}</div>
        </div>
      </li>`).join('');
}
document.getElementById('docChecklist').addEventListener('change', e => {
  const li = e.target.closest('li[data-id]');
  if(!li) return;
  const state = loadChecklistState();
  state[li.dataset.id] = e.target.checked;
  localStorage.setItem(CHECKLIST_STATE_KEY, JSON.stringify(state));
  li.classList.toggle('checked', e.target.checked);
  if(fbUser) pushToCloud();
});
renderChecklist();

// ---------- Know Your Rights ----------
const RIGHTS_ITEMS = [
  {title:'Warranty of habitability', body:'Landlords must keep the apartment livable — working heat (Oct 1–May 31), hot water year-round, no serious pest infestations, working smoke/CO detectors — regardless of what the lease says, including "as-is" language.'},
  {title:'Security deposit rules', body:'Capped at one month\'s rent statewide since 2019. Must be returned within 14 days of move-out, with an itemized list of any deductions if the landlord keeps part of it.'},
  {title:'Application fees', body:'Capped at $20 per applicant (or the landlord\'s actual cost, if lower) for a credit or background check.'},
  {title:'No illegal lockouts', body:'A landlord can\'t change your locks, remove your belongings, or shut off utilities to force you out — even if you\'re behind on rent. Eviction has to go through housing court.'},
  {title:'Bedbug disclosure', body:'NYC building owners must file an annual bedbug history report and disclose the building\'s infestation history to prospective tenants — this app\'s Bedbug Filings section pulls that same public data.'},
  {title:'Source-of-income & discrimination protections', body:'NYC Human Rights Law bars housing discrimination based on source of income (including housing vouchers), and federal Fair Housing Act protections apply on top of that.'},
  {title:'Free tenant help', raw:true, body:`
      <a href="https://www.metcouncilonhousing.org/" target="_blank" rel="noopener">Met Council on Housing</a> — tenant rights hotline<br>
      <a href="https://www.courts.state.ny.us/courts/nyc/housing/" target="_blank" rel="noopener">NYC Housing Court</a> resources<br>
      <a href="https://www.legalaidnyc.org/" target="_blank" rel="noopener">The Legal Aid Society</a> — free legal help for eligible tenants<br>
      <a href="https://hcr.ny.gov/tenants-rights-guide" target="_blank" rel="noopener">NYS Homes & Community Renewal — Tenants' Rights Guide</a>
    `}
];
document.getElementById('rightsAccordion').innerHTML = RIGHTS_ITEMS.map(r => `
    <details class="rights-item">
      <summary>${esc(r.title)}</summary>
      <div class="ri-body">${r.raw ? r.body : esc(r.body)}</div>
    </details>`).join('');
