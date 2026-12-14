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
// Generic "jump to another tab" link, used inline in hint copy (e.g. Explore a
// Neighborhood pointing back to Check an Address) — bound once at the document
// level since these links can appear inside any card, not just resultsEl.
document.addEventListener('click', e => {
  const link = e.target.closest('[data-tab-link]');
  if(!link) return;
  e.preventDefault();
  switchTab(link.dataset.tabLink);
});
