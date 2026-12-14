// Building alerts: tell the server which Watchlist buildings to check for new HPD
// violations and complaints (see api/building-alerts.js), and show what it found.
// Loaded as a plain script by index.html after watchlist.js; the order there matters (see README.md).
"use strict";

const ALERTS_KEY = 'nycAptAlerts'; // {token, seenAt} once alerts are on
const ALERTS_API = '/api/building-alerts';
const alertsContainer = document.getElementById('alertsContainer');
let alertsInfo = null;     // last answer from the server, or {configured:false}
let alertsSyncTimer = null;

function loadAlertsState(){
  try{ return JSON.parse(localStorage.getItem(ALERTS_KEY)) || null; }catch(e){ return null; }
}
function saveAlertsState(s){
  if(s) localStorage.setItem(ALERTS_KEY, JSON.stringify(s)); else localStorage.removeItem(ALERTS_KEY);
}
// What the server needs to query a building: the same street spellings the app matches with.
function alertBuildings(){
  return loadWatchlist().map(item => ({
    house: item.houseNumber, boro: item.borough,
    forms: streetForms(streetTokens(item.street)),
    label: `${item.houseNumber} ${item.street}, ${BORO_NAMES[item.borough] || item.borough}`
  }));
}
async function alertsPost(extra){
  const st = loadAlertsState();
  const res = await fetch(ALERTS_API, {method:'POST', headers:{'Content-Type':'application/json'},
    body: JSON.stringify({token: st && st.token, buildings: alertBuildings(), ...extra})});
  const data = await res.json();
  if(!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}
// Called by persistWatchlist: keep the server's list in step with the Watchlist.
function syncAlertBuildings(){
  if(!loadAlertsState()) return;
  clearTimeout(alertsSyncTimer);
  alertsSyncTimer = setTimeout(() => {
    alertsPost({}).then(d => { alertsInfo = d; }).catch(e => console.warn('Alert sync failed', e));
  }, 1500);
}
async function refreshAlerts(){
  const st = loadAlertsState();
  try{
    const res = await fetch(st ? `${ALERTS_API}?token=${st.token}` : ALERTS_API);
    alertsInfo = res.ok ? await res.json() : {configured:false};
  }catch(e){ alertsInfo = {configured:false}; }
  if(st && alertsInfo.missing){ // server forgot this device (storage reset): register again
    try{ alertsInfo = await alertsPost({}); saveAlertsState({...st, token: alertsInfo.token}); }catch(e){ /* try next time */ }
  }
  paintAlertsBadge();
}
function unseenAlerts(){
  const st = loadAlertsState();
  if(!st || !alertsInfo || !alertsInfo.alerts) return 0;
  return alertsInfo.alerts.filter(a => a.at > (st.seenAt || '')).length;
}
function paintAlertsBadge(){
  const btn = document.querySelector('.tab-btn[data-tab="watchlist"]');
  if(!btn) return;
  let dot = btn.querySelector('.alert-dot');
  const n = unseenAlerts();
  if(!n){ if(dot) dot.remove(); return; }
  if(!dot){ dot = document.createElement('span'); dot.className = 'alert-dot'; btn.appendChild(dot); }
  dot.textContent = n;
  dot.title = `${n} new building alert${n > 1 ? 's' : ''}`;
}

function alertItemHtml(a){
  const lines = [
    ...a.violations.slice(0, 5).map(v => `<li><span class="alert-cls cls-${esc(v.cls)}">${esc(v.cls)}</span> ${esc(v.text || 'Violation')} <span class="muted">${fmtDate(v.date)}${v.apt ? ` · apt ${esc(v.apt)}` : ''}</span></li>`),
    ...a.complaints.slice(0, 5).map(c => `<li><span class="alert-cls cls-cmp">311</span> ${esc(c.problems.join('; ') || 'Complaint')} <span class="muted">${fmtDate(c.date)}${c.apt ? ` · apt ${esc(c.apt)}` : ''}</span></li>`)
  ];
  const more = a.violations.length + a.complaints.length - lines.length;
  const nv = a.violations.length, nc = a.complaints.length;
  const head = [nv ? `${nv} new violation${nv > 1 ? 's' : ''}` : '', nc ? `${nc} new complaint${nc > 1 ? 's' : ''}` : ''].filter(Boolean).join(' and ');
  return `<div class="alert-item">
      <div class="alert-head"><strong>${esc(a.label)}</strong> <span class="muted">${esc(head)} · found ${fmtDate(a.at)}</span></div>
      <ul>${lines.join('')}${more > 0 ? `<li class="muted">and ${more} more</li>` : ''}</ul>
    </div>`;
}

function renderAlertsPanel(){
  if(!alertsContainer) return;
  if(!alertsInfo){ refreshAlerts().then(renderAlertsPanel); return; }
  if(!alertsInfo.configured || !loadWatchlist().length){ alertsContainer.innerHTML = ''; return; }
  const st = loadAlertsState();
  const emailNote = !alertsInfo.emailAvailable
    ? '<p class="hint">Email alerts are not set up on this site yet, so new records show here and as a dot on the Watchlist tab.</p>'
    : '';
  let body;
  if(!st){
    body = `<p class="hint">Get told when a building on your Watchlist gets a new HPD violation or complaint. Checked about every 6 hours from NYC Open Data.</p>
      ${emailNote}
      <form class="alerts-form" id="alertsOnForm">
        ${alertsInfo.emailAvailable ? '<input type="email" id="alertsEmail" placeholder="Email (optional)" autocomplete="email">' : ''}
        <button type="submit">🔔 Turn on alerts</button>
      </form>`;
  } else {
    const list = alertsInfo.alerts || [];
    const email = alertsInfo.email
      ? (alertsInfo.emailConfirmed ? `Emailing ${esc(alertsInfo.email)}.` : `Check ${esc(alertsInfo.email)} for a confirmation link.`)
      : '';
    body = `<p class="hint">Watching ${loadWatchlist().length} building${loadWatchlist().length > 1 ? 's' : ''} for new HPD violations and complaints. ${email}</p>
      ${emailNote}
      ${list.length ? `<div class="alert-list">${list.slice(0, 10).map(alertItemHtml).join('')}</div>`
                    : '<p class="empty">Nothing new yet. The first check records what is already on file, so only records filed after that show up here.</p>'}
      <form class="alerts-form" id="alertsEmailForm">
        ${alertsInfo.emailAvailable ? `<input type="email" id="alertsEmail" placeholder="Email for alerts" value="${esc(alertsInfo.email || '')}" autocomplete="email"><button type="submit" class="secondary">Save email</button>` : ''}
        <button type="button" class="secondary" id="alertsOffBtn">Turn off alerts</button>
      </form>`;
    // They're looking at them now. Server and device clocks can differ, so use the newest alert's time too.
    saveAlertsState({...st, seenAt: [new Date().toISOString(), ...list.map(a => a.at)].sort().pop()});
    paintAlertsBadge();
  }
  alertsContainer.innerHTML = `<div class="card full alerts-card">
      ${cardHead('🔔', 2, `<div class="section-title"><h2>Building alerts</h2>${st ? '<span class="badge">On</span>' : ''}</div>`)}
      ${body}
      <p class="alerts-status muted" id="alertsStatus" role="status"></p>
    </div>`;
}

async function alertsSubmit(fn, okMsg){
  const status = document.getElementById('alertsStatus');
  if(status) status.textContent = 'Saving…';
  try{
    alertsInfo = await fn();
    renderAlertsPanel();
    const s2 = document.getElementById('alertsStatus');
    if(s2) s2.textContent = alertsInfo.confirmError || (alertsInfo.confirmSent ? 'Check your inbox to confirm the address.' : okMsg);
  }catch(e){
    if(status) status.textContent = `Couldn't save: ${e.message}`;
  }
}
if(alertsContainer){
  alertsContainer.addEventListener('submit', e => {
    e.preventDefault();
    const emailInput = document.getElementById('alertsEmail');
    const email = emailInput ? emailInput.value.trim() : '';
    if(e.target.id === 'alertsOnForm'){
      alertsSubmit(async () => {
        const d = await alertsPost(email ? {email} : {});
        saveAlertsState({token: d.token, seenAt: new Date().toISOString()});
        return d;
      }, 'Alerts are on.');
    } else if(e.target.id === 'alertsEmailForm'){
      alertsSubmit(() => alertsPost({email: email || null}), email ? 'Email saved.' : 'Emails stopped.');
    }
  });
  alertsContainer.addEventListener('click', e => {
    if(!e.target.closest('#alertsOffBtn')) return;
    alertsSubmit(async () => {
      const d = await alertsPost({buildings: [], email: null});
      saveAlertsState(null);
      return {...d, alerts: []};
    }, 'Alerts are off.');
  });
}
if(loadAlertsState()) refreshAlerts(); // paint the new-alerts dot on load
