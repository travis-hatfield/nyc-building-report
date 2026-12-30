// Page-level extras: footer terms link, service worker, scroll reveal and the pinned tabs.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// Footer "Terms & Disclaimer" link opens the collapsed <details> block below
// it (rather than duplicating the text inline) and scrolls it into view.
const footerTermsLink = document.getElementById('footerTermsLink');
if(footerTermsLink){
  footerTermsLink.addEventListener('click', e => {
    e.preventDefault();
    const details = document.getElementById('termsDetails');
    if(!details) return;
    details.open = true;
    details.scrollIntoView({behavior:'smooth', block:'center'});
  });
}

// Service worker registration for the PWA offline shell. Runs after the initial
// paint has finished (defer to window.load) so it doesn't compete with first
// render for network. Failures are silent — the app still works without it.
if('serviceWorker' in navigator){
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(err => {
      console.warn('Service worker registration failed:', err);
    });
  });
}

// Scroll-reveal for the Apple-style report layout. Uses IntersectionObserver
// so it's cheap and stops observing an element once it's revealed. A single
// observer instance watches for `.reveal` elements added anywhere in the DOM
// — new ones (from runSearch's report template, for example) get picked up
// by a MutationObserver on the results container.
if('IntersectionObserver' in window){
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach(e => {
      if(e.isIntersecting){
        e.target.classList.add('in');
        revealObserver.unobserve(e.target);
      }
    });
  }, {threshold: 0.12, rootMargin: '0px 0px -40px 0px'});
  function armReveal(root){
    root.querySelectorAll('.reveal:not(.in)').forEach(el => revealObserver.observe(el));
  }
  // Initial pass
  armReveal(document);
  // Every time #results gets new content (from runSearch, watchlist recheck,
  // etc.), pick up any new .reveal elements. Debounced trivially via requestAnimationFrame.
  const resultsRoot = document.getElementById('results');
  if(resultsRoot){
    const mo = new MutationObserver(() => {
      requestAnimationFrame(() => armReveal(resultsRoot));
    });
    mo.observe(resultsRoot, {childList:true, subtree:true});
  }
} else {
  // Fallback: no IO, just show everything
  document.querySelectorAll('.reveal').forEach(el => el.classList.add('in'));
}

// Only the tabs stay pinned: the nav sticks with its title row scrolled out of view.
// --nav-pinned is what's left on screen, so jumps to a section land below it.
function measureNav(){
  const nav = document.querySelector('.apple-nav');
  const tabs = nav && nav.querySelector('.tabs');
  if(!tabs) return;
  const groups = nav.querySelector('.tab-groups');
  const hidden = (groups && groups.offsetHeight ? groups : tabs).offsetTop;
  document.documentElement.style.setProperty('--nav-hidden', `${hidden}px`);
  document.documentElement.style.setProperty('--nav-pinned', `${nav.offsetHeight - hidden}px`);
}
measureNav();
window.addEventListener('load', measureNav);
window.addEventListener('resize', measureNav);
if('ResizeObserver' in window) new ResizeObserver(measureNav).observe(document.querySelector('.apple-nav'));
