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

// ---------- Rent increase checker ----------
// Rent Guidelines Board limits for rent-stabilized renewals, by the date the new lease
// starts. The Board votes each June; add the next row when it does.
// https://rentguidelinesboard.cityofnewyork.us/current-guidelines/
const RENT_GUIDELINES = [
  {from:'2025-10-01', to:'2026-09-30', 1:3, 2:4.5},
  {from:'2026-10-01', to:'2027-09-30', 1:0, 2:0}
];
// Good Cause Eviction: 5% plus local inflation, at most 10%. The state resets it each year.
// https://www.nyc.gov/site/hpd/services-and-information/good-cause-eviction.page
const GOOD_CAUSE = {pct:8.38, asOf:'May 4, 2026'};

function rentGuidelineFor(dateStr){
  return RENT_GUIDELINES.find(g => dateStr >= g.from && dateStr <= g.to) || null;
}
// Local date, not UTC, so an evening in New York is still today.
function todayStr(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,'0')}-${String(d.getDate()).padStart(2,'0')}`;
}
function guidelineText(g){
  return g[1] === g[2] ? `${g[1]}% for one- and two-year leases` : `${g[1]}% for one year, ${g[2]}% for two`;
}
function checkRentIncrease(oldRent, newRent, start, years){
  const pct = (newRent - oldRent) / oldRent * 100;
  const g = rentGuidelineFor(start);
  const limit = p => Math.round(oldRent * (100 + p)) / 100;
  const stabilized = g && {pct:g[years], max:limit(g[years])};
  const goodCause = {pct:GOOD_CAUSE.pct, max:limit(GOOD_CAUSE.pct)};
  // A cent of slack, so a limit rounded to the dollar still passes.
  [stabilized, goodCause].forEach(r => { if(r) r.ok = newRent <= r.max + 0.01; });
  return {pct, stabilized, goodCause, needsNotice: pct >= 5};
}

const rentCheckResultEl = document.getElementById('rentCheckResult');
document.getElementById('rentCheckStart').value = todayStr();
function runRentCheck(){
  const oldRent = Number(document.getElementById('rentCheckOld').value);
  const newRent = Number(document.getElementById('rentCheckNew').value);
  const start = document.getElementById('rentCheckStart').value || todayStr();
  const years = Number(document.getElementById('rentCheckYears').value);
  if(!(oldRent > 0) || !(newRent > 0)){
    rentCheckResultEl.innerHTML = '<p class="err">Enter your current rent and the new rent.</p>';
    return;
  }
  const r = checkRentIncrease(oldRent, newRent, start, years);
  const money = n => '$' + n.toLocaleString('en-US', {minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2});
  const pctText = `${Math.abs(r.pct).toFixed(1).replace(/\.0$/, '')}%`;
  const rule = (title, tone, verdict, body) => `<div class="rent-rule ${tone}"><div class="rr-title">${title}</div><div class="rr-verdict">${verdict}</div><p>${body}</p></div>`;
  const rules = [];
  if(!r.stabilized){
    rules.push(rule('If your apartment is rent stabilized', 'unknown', 'No limit on file for that start date',
      'See the <a href="https://rentguidelinesboard.cityofnewyork.us/current-guidelines/" target="_blank" rel="noopener">Rent Guidelines Board</a> for the limit that applies.'));
  } else {
    rules.push(rule('If your apartment is rent stabilized', r.stabilized.ok ? 'good' : 'bad',
      r.stabilized.ok ? 'Within the limit' : `${money(newRent - r.stabilized.max)} a month over the limit`,
      `The limit for a ${years === 1 ? 'one' : 'two'}-year renewal starting then is ${r.stabilized.pct}%, or ${money(r.stabilized.max)}. Approved building or apartment improvements can add to it. Ask the state for your <a href="https://hcr.ny.gov/rent-history" target="_blank" rel="noopener">free rent history</a> to confirm your status and legal rent.`));
  }
  rules.push(rule('If Good Cause Eviction covers you', r.goodCause.ok ? 'good' : 'warn',
    r.goodCause.ok ? 'Within the standard' : `${money(newRent - r.goodCause.max)} a month over the standard`,
    `In NYC an increase above ${GOOD_CAUSE.pct}% (${money(r.goodCause.max)} for you) is presumed unreasonable, and the landlord would have to justify it in court. Standard as of ${GOOD_CAUSE.asOf}. Not covered: rent-stabilized units, condos and co-ops, landlords with 10 or fewer units in the state, owner-occupied buildings with 10 or fewer, buildings opened since 2009, and high rents. Your lease must say whether you are covered.`));
  rentCheckResultEl.innerHTML = `
    <div class="calc-total">
      <div class="n">${r.pct < 0 ? '-' : r.pct > 0 ? '+' : ''}${pctText}</div>
      <div class="l">${r.pct > 0 ? `${money(newRent - oldRent)} more a month, ${money((newRent - oldRent) * 12)} a year` : r.pct < 0 ? `${money(oldRent - newRent)} less a month` : 'No change in rent'}</div>
    </div>
    <div class="rent-rules">${rules.join('')}</div>
    ${r.needsNotice ? '<p class="hint" style="margin-top:12px;">For an increase of 5% or more, the landlord owes you written notice: 30 days if you have lived there under a year, 60 days for one to two years, 90 days for longer.</p>' : ''}
    <p class="hint" style="margin-top:8px;">If neither rule covers you, there is no legal cap on the increase. General information, not legal advice. <a href="https://www.nyc.gov/site/hpd/services-and-information/good-cause-eviction.page" target="_blank" rel="noopener">Check Good Cause coverage</a>.</p>`;
}
document.getElementById('rentCheckBtn').addEventListener('click', runRentCheck);
['rentCheckOld','rentCheckNew'].forEach(id => document.getElementById(id).addEventListener('keydown', e => { if(e.key === 'Enter') runRentCheck(); }));

// ---------- Lease red-flag scanner ----------
const leaseScanBtn = document.getElementById('leaseScanBtn');
const leaseClearBtn = document.getElementById('leaseClearBtn');
const leaseTextEl = document.getElementById('leaseText');
const leaseResultEl = document.getElementById('leaseResult');

// Each pattern is tested against one sentence at a time, so a word in one clause can't be
// read together with a word in the next. `test` is a regex or a function; `not` skips
// sentences that say the opposite. Keyword matching, not exhaustive.
// Severity is "worth asking about" (medium) vs. "worth verifying against the law before
// signing" (high), never a claim that the clause is definitely illegal or unenforceable.
const NUMBER_WORDS = {two:2, three:3, four:4, five:5, six:6, seven:7, ten:10, fifteen:15, twenty:20,
  thirty:30, 'forty-five':45, 'forty five':45, sixty:60, ninety:90};
function maxAmount(s, re){
  let max = 0, m;
  const g = new RegExp(re.source, 'gi');
  while((m = g.exec(s))) max = Math.max(max, NUMBER_WORDS[m[1].toLowerCase()] || Number(m[1].replace(/,/g, '')) || 0);
  return max;
}
const DOLLARS_RE = /\$\s*([\d,]+(?:\.\d+)?)/;
const PERCENT_RE = /(\d+(?:\.\d+)?|five|ten|fifteen|twenty)\s*(?:\(\d+%?\)\s*)?(?:%|percent)/;
const DAYS_RE = /(\d+|ten|fifteen|twenty|thirty|forty[- ]five|sixty|ninety)\s*(?:\(\d+\)\s*)?(?:calendar\s+|business\s+)?days/;

const LEASE_FLAG_PATTERNS = [
  { test:s => /\blate\s+(fee|charge|payment)|\b(fee|charge|penalty)\b.{0,40}\blate\b/i.test(s)
      && (maxAmount(s, DOLLARS_RE) > 50 || maxAmount(s, PERCENT_RE) > 5 || /(per|each|every)\s+day|daily/i.test(s)),
    severity:'high', title:'Late fee above the legal cap',
    explain:'New York caps late fees at $50 or 5% of the monthly rent, whichever is less, and only once rent is more than five days late.' },
  { test:s => /deposit/i.test(s) && /\b(two|three|four|six|[2-9])\s*(\(\d\)\s*)?months?.{0,3}\s+(of\s+)?rent/i.test(s),
    severity:'high', title:'Deposit above one month of rent',
    explain:'Security deposits in New York are capped at one month of rent. Anything collected beyond that is worth challenging before you pay it.' },
  { test:s => /deposit/i.test(s) && /return|refund/i.test(s) && maxAmount(s, DAYS_RE) > 14,
    severity:'high', title:'Slow deposit return',
    explain:'The landlord has 14 days after you move out to return the deposit with an itemized list of any deductions. A longer period in the lease does not change that.' },
  { test:/non-?refundable/i, not:/\bnot\s+(be\s+)?(a\s+)?non-?refundable/i, severity:'high', title:'Non-refundable fee or deposit',
    explain:'Security deposits in NY must be refundable (minus lawful deductions) and returned within 14 days of move-out with an itemized list. A non-refundable fee may be part of the deposit under another name, so ask what it covers.' },
  // The jury waiver has its own entry, so it is cut out before looking for other waivers.
  { test:s => /waive[sd]?\b.{0,40}\b(rights?|claims?|defenses?|protections?)\b/i
      .test(s.replace(/waive[sd]?\b.{0,40}(trial\s+by\s+jury|jury\s+trial)/ig, '')),
    not:/\b(landlord|owner|lessor)\s+(hereby\s+)?waives|\bnot\s+(be\s+deemed\s+(to\s+(be\s+)?)?)?(a\s+)?waiv/i, severity:'high', title:'Tenant waives a right',
    explain:'Many tenant protections (habitability, protection from retaliation and others) can\'t be waived by lease language, regardless of what the lease says. Confirm which right this refers to.' },
  { test:/as-?is\s+condition|accepts?\s+the\s+(apartment|unit|premises)\s+(in\s+)?["“']?as[- ]?is/i, severity:'medium', title:'As-is condition clause',
    explain:'Even with an as-is clause, landlords are still legally required to maintain a habitable apartment: heat, hot water, working locks, and no serious pest or safety issues.' },
  { test:/(landlord|owner|lessor|management|agent)\b.{0,80}\b(change|replace)\s+the\s+locks|remove\s+(the\s+)?tenant.{0,20}(belongings|property|possessions)|self-?help\s+eviction|shut\s*off.{0,20}utilit/i,
    not:/(tenant|lessee|occupant)s?\s+(shall|may|must|will|can|agrees?|is|are)\s*(to\s+)?not|(landlord|owner|lessor)\s+(shall|may|must|will|can)\s*not/i,
    severity:'high', title:'Landlord may change locks or remove belongings',
    explain:'Changing locks, removing belongings, or shutting off utilities to force a tenant out without a court order is illegal in NY regardless of lease terms. Evictions must go through housing court.' },
  { test:/(balance|remainder|remaining)\b.{0,40}\brent\b|\brent\b.{0,60}\b(balance|remainder)\s+of\s+the\s+(lease|term)|accelerat\w*.{0,40}\brent\b|\brent\b.{0,40}accelerat/i,
    severity:'high', title:'All remaining rent due if you leave early',
    explain:'If you move out early, a New York landlord has to make a reasonable effort to re-rent the apartment, and can\'t collect rent from you once a new tenant is paying.' },
  { test:s => /broker/i.test(s) && /fee|commission/i.test(s) && /(tenant|lessee|applicant)s?\b.{0,80}\b(pay|owe|responsible|liable)/i.test(s),
    not:/tenant\s+(shall|will|does)\s+not/i, severity:'high', title:'Tenant pays a broker fee',
    explain:'Since June 2025, the FARE Act bars charging you for a broker the landlord hired. You should only owe a fee to a broker you hired yourself.' },
  { test:/(landlord|owner|lessor|agent|management)\b.{0,80}\b(enter|entry|access)\b.{0,80}(at\s+any\s+time|without\s+(any\s+)?(prior\s+|advance\s+)?notice)/i,
    not:/\bnot\s+(enter|have\s+access)|emergenc/i, severity:'medium', title:'Entry without notice',
    explain:'Outside an emergency, a landlord is expected to give reasonable notice and come at a reasonable hour. Ask for the notice period to be written in.' },
  { test:s => /credit\s+(check|report)\s+fee|background\s+check\s+fee|application\s+fee|(processing|move-?in)\s+fee/i.test(s) && maxAmount(s, DOLLARS_RE) !== 0 && maxAmount(s, DOLLARS_RE) <= 20 ? false
      : /credit\s+(check|report)\s+fee|background\s+check\s+fee|application\s+fee/i.test(s),
    severity:'medium', title:'Application or credit check fee',
    explain:'NY caps the fee for credit and background checks at $20, or the actual cost if lower, and other application fees are generally not allowed. Check the amount being charged.' },
  { test:/\bno\s+(pets?|animals?|dogs?)\b|\b(pets?|animals?|dogs?)\s+(is|are|shall\s+be)\s+(strictly\s+)?(not\s+(permitted|allowed)|prohibited|forbidden)|shall\s+not\s+(keep|have|harbor|bring).{0,40}\b(pets?|animals?|dogs?)\b/i,
    severity:'medium', title:'No-pets clause',
    explain:'A no-pets clause generally doesn\'t override the separate duty to accommodate service animals and emotional support animals under fair housing law.' },
  { test:/automatic(ally)?\s+(lease\s+)?(renew|extend|extension)|evergreen\s+clause/i, severity:'medium', title:'Automatic lease renewal',
    explain:'Check the notice window for opting out, because missing it can lock you in for another term. New York generally requires the landlord to remind you in writing 15 to 30 days before that deadline.' },
  { test:/sublet(ting)?\s+(is\s+)?(strictly\s+)?prohibited|no\s+subletting\s+under\s+any|(shall|may)\s+not\s+sublet.{0,40}under\s+any/i, severity:'medium', title:'Outright sublet ban',
    explain:'In buildings with four or more units, New York law lets tenants ask to sublet, and the landlord can\'t unreasonably refuse. An absolute ban may not hold up.' },
  { test:/airbnb|short-?term\s+rental|transient\s+(use|occupan|guest)/i, severity:'medium', title:'Short-term rental rule',
    explain:'NYC bars most apartment rentals under 30 days unless the host is registered and present, so this clause usually matches the law. Know it before you plan to list the place.' },
  { test:/tenant\s+(is\s+|shall\s+be\s+)?responsible\s+for\s+all\s+repairs|tenant\s+shall\s+(make|pay\s+for)\s+all\s+repairs|no\s+repairs?\s+by\s+(the\s+)?landlord/i, severity:'high', title:'Tenant responsible for all repairs',
    explain:'The duty to keep an apartment livable generally can\'t be shifted onto the tenant. Landlords remain responsible for it even if the lease assigns all repairs to you.' },
  { test:/waive[sd]?\b.{0,40}(trial\s+by\s+jury|jury\s+trial)/i, severity:'medium', title:'Waives right to a jury trial',
    explain:'Common in NYC leases and generally enforceable, but it affects how a future dispute with the landlord would be decided.' },
  { test:/joint(ly)?\s+and\s+several(ly)?/i, severity:'medium', title:'Joint and several liability',
    explain:'If you have roommates, each of you can be held responsible for the full rent if another doesn\'t pay. Not illegal, but worth knowing before signing with roommates.' },
  { test:/(tenant|lessee)\b.{0,120}attorney.{0,4}\s*fees?|attorney.{0,4}\s*fees?.{0,80}\b(by|from)\s+(the\s+)?(tenant|lessee)|attorney.{0,15}fees?.{0,40}(landlord|owner)/i,
    not:/prevailing\s+party/i, severity:'medium', title:'One-sided attorney fees clause',
    explain:'When a New York lease lets the landlord recover attorney fees, the law gives you the same right if you win. Worth knowing if a dispute reaches court.' }
];

function leaseSentences(text){
  return text.replace(/\s+/g, ' ').replace(/([.;!?])\s+(?=[A-Z0-9("“])/g, '$1\n').split('\n');
}
function scanLease(text){
  const sentences = leaseSentences(text);
  const flags = [];
  LEASE_FLAG_PATTERNS.forEach(p => {
    const hit = sentences.find(s => (typeof p.test === 'function' ? p.test(s) : p.test.test(s)) && !(p.not && p.not.test(s)));
    if(hit) flags.push({...p, quote: hit.trim().length > 220 ? hit.trim().slice(0, 217) + '…' : hit.trim()});
  });
  return flags;
}
// Since Aug 18 2024 a lease has to say whether the apartment has Good Cause protection.
// Only worth raising when the paste looks like a whole lease rather than one clause.
function missingGoodCauseNotice(text){
  return text.length > 5000 && !/good\s+cause/i.test(text);
}

leaseScanBtn.addEventListener('click', () => {
  const text = leaseTextEl.value || '';
  if(!text.trim()){
    leaseResultEl.innerHTML = `<p class="err">Paste some lease text first.</p>`;
    return;
  }
  const flags = scanLease(text);
  const noticeHint = missingGoodCauseNotice(text)
    ? '<p class="hint" style="margin-top:10px;">No mention of Good Cause Eviction. Leases have had to say whether the apartment is covered since August 2024, so ask for that notice.</p>' : '';
  if(!flags.length){
    leaseResultEl.innerHTML = `<p class="empty">Nothing on our checklist matched. The scanner only catches known patterns, so this is not a clean bill of health.</p>${noticeHint}`;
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
      ${noticeHint}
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
  {title:'Rent-stabilized increases', body:`The Rent Guidelines Board sets the most a stabilized rent can rise at renewal. ${rentGuidelineFor(todayStr()) ? `For leases starting now it is ${guidelineText(rentGuidelineFor(todayStr()))}.` : 'Check its site for the current limits.'} You also have the right to renew.`},
  {title:'Good Cause Eviction', body:`Many market-rate tenants are covered since 2024. The landlord needs a valid reason not to renew, and in NYC an increase above ${GOOD_CAUSE.pct}% (as of ${GOOD_CAUSE.asOf}) is presumed unreasonable. Small landlords, condos, co-ops, newer buildings and high rents are exempt. Your lease must say whether you are covered.`},
  {title:'Broker fees', body:'Since June 2025, whoever hires the broker pays the broker. If the landlord listed the apartment through one, you can\'t be charged for it.'},
  {title:'Late fees', body:'Rent has to be more than five days late before a fee applies, and the fee can\'t be more than $50 or 5% of the monthly rent, whichever is less.'},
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
