// Tab switching.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Tabs ----------
function switchTab(tab){
  document.querySelectorAll('.tab-panel').forEach(p => p.classList.toggle('active', p.id === `tab-${tab}`));
  document.querySelectorAll('.tab-btn').forEach(b => {
    const active = b.dataset.tab === tab;
    b.classList.toggle('active', active);
    b.setAttribute('aria-selected', active ? 'true' : 'false');
    // Roving tabindex: only the selected tab is in the Tab order; arrow keys move between tabs.
    b.tabIndex = active ? 0 : -1;
  });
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
    // If the user just ran a Check search and hopped over here, prefill the
    // address so they don't have to retype it. Only when the input is empty —
    // if they've already typed something in Nearby, respect that.
    const nearbyInput = document.getElementById('nearbyInput');
    if(nearbyInput && !nearbyInput.value.trim() && currentSearch){
      nearbyInput.value = `${currentSearch.houseNumber} ${currentSearch.street}, ${BORO_NAMES[currentSearch.borough] || currentSearch.borough}`;
    }
  }
}
document.querySelectorAll('.tab-btn').forEach(btn => btn.addEventListener('click', () => switchTab(btn.dataset.tab)));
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
