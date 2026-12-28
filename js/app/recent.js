// Recent searches: the last few building reports, as one-tap chips under the search
// form, each with the grade it got. Kept on this device only (localStorage).
// Loaded as a plain script by index.html after search.js; see README.md.
"use strict";

const RECENT_KEY = 'nycRecentSearches';
const RECENT_MAX = 6;
const RECENT_EXAMPLES = [
  {name:'The Dakota',  houseNumber:'1',    street:'West 72 Street', borough:'MANHATTAN'},
  {name:'The Ansonia', houseNumber:'2109', street:'Broadway',       borough:'MANHATTAN'},
  {name:'Clock Tower', houseNumber:'1',    street:'Main Street',    borough:'BROOKLYN'}
];

function loadRecentSearches(){
  try{
    const list = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(list) ? list.filter(r => r && r.houseNumber && r.street && r.borough) : [];
  }catch(_){ return []; }
}

function saveRecentSearches(list){
  try{ localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_MAX))); }catch(_){}
}

const recentKey = r => `${r.houseNumber}|${r.street}|${r.borough}`.toUpperCase().replace(/\s+/g, ' ');

function recordRecentSearch(search){
  const entry = {
    houseNumber: search.houseNumber, street: search.street, borough: search.borough,
    grade: isFullGrade(search.gradeInfo) ? search.gradeInfo.grade : '', at: Date.now()
  };
  const list = loadRecentSearches().filter(r => recentKey(r) !== recentKey(entry));
  saveRecentSearches([entry, ...list]);
  renderRecentSearches();
}

function renderRecentSearches(){
  const slot = document.getElementById('recentSearches');
  if(!slot) return;
  const list = loadRecentSearches();
  slot.hidden = false;
  if(!list.length){
    // First visit: a few well-known buildings to try, so the report is one tap away.
    slot.innerHTML = `<span class="recent-label">Try</span>${RECENT_EXAMPLES.map((r, i) => `
      <button type="button" class="recent-chip recent-example" data-example="${i}" title="Run a sample report">
        <span>${esc(r.name)}<small>, ${esc(r.houseNumber)} ${esc(r.street)}</small></span>
      </button>`).join('')}`;
    return;
  }
  slot.innerHTML = `<span class="recent-label">Recent</span>${list.map((r, i) => `
    <button type="button" class="recent-chip" data-i="${i}" title="Run this report again">
      ${r.grade ? `<span class="recent-grade grade-${esc(r.grade)}">${esc(r.grade)}</span>` : ''}
      <span>${esc(r.houseNumber)} ${esc(r.street)}<small>, ${esc(BORO_NAMES[r.borough] || r.borough)}</small></span>
    </button>`).join('')}
    <button type="button" class="recent-clear" title="Forget recent searches on this device">Forget</button>`;
}

document.getElementById('recentSearches')?.addEventListener('click', e => {
  if(e.target.closest('.recent-clear')){
    saveRecentSearches([]);
    renderRecentSearches();
    return;
  }
  const chip = e.target.closest('.recent-chip');
  if(!chip) return;
  const r = chip.dataset.example !== undefined
    ? RECENT_EXAMPLES[Number(chip.dataset.example)]
    : loadRecentSearches()[Number(chip.dataset.i)];
  if(!r) return;
  document.getElementById('houseNumber').value = r.houseNumber;
  document.getElementById('streetName').value = r.street;
  document.getElementById('borough').value = r.borough;
  runSearch();
});

renderRecentSearches();
