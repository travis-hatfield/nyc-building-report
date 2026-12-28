// Tab switching.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Tabs ----------
// Each tab keeps its own scroll position, so going to a report and back to a long list
// returns to the same place, and a tab opened for the first time starts at its top.
const tabScroll = {};
function navHiddenHeight(){
  return parseFloat(document.documentElement.style.getPropertyValue('--nav-hidden')) || 0;
}
function restoreTabScroll(from, to){
  if(from === to) return;
  const y = window.scrollY;
  tabScroll[from] = y;
  // Once the title row has scrolled away, keep it away rather than jumping the tab bar down.
  const top = tabScroll[to] ?? Math.min(y, navHiddenHeight());
  if(top !== y) window.scrollTo({top, behavior:'instant'});
}

// Phones show four groups with only the current group's tabs under them.
const groupLastTab = {};
function syncTabGroup(tab){
  const btn = document.querySelector(`.tab-btn[data-tab="${tab}"]`);
  if(!btn) return;
  const group = btn.dataset.group;
  groupLastTab[group] = tab;
  const inGroup = [...document.querySelectorAll('.tab-btn')].filter(b => {
    const mine = b.dataset.group === group;
    b.classList.toggle('in-group', mine);
    return mine;
  });
  document.querySelector('.tabs').classList.toggle('single', inGroup.length === 1);
  document.querySelectorAll('.tab-group').forEach(b => b.setAttribute('aria-pressed', String(b.dataset.group === group)));
}

function switchTab(tab){
  const from = document.querySelector('.tab-btn.active')?.dataset.tab;
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  document.querySelectorAll('.tab-btn').forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    // Roving tabindex: only the selected tab is in the Tab order; arrow keys move between tabs.
    b.tabIndex = active ? 0 : -1;
  });
  syncTabGroup(tab);
  if(tab === 'watchlist'){
    renderWatchlistPanel();
    // Fire-and-forget: silently re-fetch any building whose saved values
    // are more than 6h old, so the reader sees fresh numbers instead of
    // whatever was true weeks ago when they saved it.
    autoRecheckWatchlist();
    renderAlertsPanel();
  }
  if(tab === 'listings') renderSavedListings(); // reflect any cloud updates arrived since last time
  if(tab === 'nearby'){
    // Start with the building last searched. Replace an address this filled in earlier, but
    // never one the visitor typed.
    const nearbyInput = document.getElementById('nearbyInput');
    const typed = nearbyInput.value.trim();
    if(currentSearch && (!typed || typed === nearbyInput.dataset.filled)){
      nearbyInput.value = `${currentSearch.houseNumber} ${currentSearch.street}, ${BORO_NAMES[currentSearch.borough] || currentSearch.borough}`;
      nearbyInput.dataset.filled = nearbyInput.value;
    }
  }
  restoreTabScroll(from, tab);
}
document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
// A group opens the tab last used in it. click(), so tabs that load on first click start.
document.querySelectorAll('.tab-group').forEach(b => b.addEventListener('click', () => {
  const group = b.dataset.group;
  const tab = groupLastTab[group] || document.querySelector(`.tab-btn[data-group="${group}"]`).dataset.tab;
  document.querySelector(`.tab-btn[data-tab="${tab}"]`).click();
}));
syncTabGroup('check');
// The Watchlist tab is hidden on phones (it is alone in its group), so its count and
// new-alert dot are copied onto the Saved button.
(function mirrorSavedCount(){
  const tab = document.querySelector('.tab-btn[data-tab="watchlist"]');
  const btn = document.querySelector('.tab-group[data-group="saved"]');
  const paint = () => {
    const dot = tab.querySelector('.alert-dot');
    const count = tab.querySelector('.tab-count').textContent;
    btn.innerHTML = `Saved${count ? ` <span class="tab-count">${esc(count)}</span>` : ''}${dot ? dot.outerHTML : ''}`;
  };
  new MutationObserver(paint).observe(tab, {childList:true, subtree:true, characterData:true});
  paint();
})();
// Arrow keys, Home and End move between tabs and select them (WAI-ARIA tabs pattern,
// automatic activation). Left/Right for the horizontal bar; Up/Down too, since the
// bar wraps on narrow screens.
document.querySelector('[role="tablist"]')?.addEventListener('keydown', e => {
  const tabs = [...document.querySelectorAll('.tab-btn')];
  const i = tabs.indexOf(e.target.closest('.tab-btn'));
  if(i < 0) return;
  const last = tabs.length - 1;
  const next = {ArrowRight: i + 1, ArrowDown: i + 1, ArrowLeft: i - 1, ArrowUp: i - 1, Home: 0, End: last}[e.key];
  if(next === undefined) return;
  e.preventDefault();
  const target = tabs[(next + tabs.length) % tabs.length];
  // click() rather than switchTab(), so tabs that lazy-load on click (Scout, Affordable) still start.
  target.click();
  target.focus();
});
// Generic "jump to another tab" link, used inline in hint copy (e.g. Explore a
// Neighborhood pointing back to Check an Address) — bound once at the document
// level since these links can appear inside any card, not just resultsEl.
document.addEventListener('click', e => {
  const link = e.target.closest('[data-tab-link]');
  if(!link) return;
  e.preventDefault();
  switchTab(link.dataset.tabLink);
});

// "Skip to content": jumps past the header and tab bar to whichever tab is open.
document.getElementById('skipLink')?.addEventListener('click', e => {
  e.preventDefault();
  const panel = document.querySelector('.tab-panel.active');
  if(panel){ panel.focus(); panel.scrollIntoView?.({block:'start'}); }
});
