// Page-level extras: footer terms link, service worker, scroll reveal, card tilt and parallax.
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

// ---------- 3D depth: mousemove tilt on cards + scroll parallax on hero ----------
// Skipped entirely on reduced-motion or on coarse pointers (touch devices,
// where the tilt has no natural trigger and the perspective feels wrong).
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const finePointer  = window.matchMedia && window.matchMedia('(pointer: fine)').matches;

if(!reduceMotion && finePointer){
  // Card tilt on mousemove. Delegates from #results (and any other container
  // holding cards) so cards rendered later by runSearch pick up the behavior
  // for free — no need to re-wire per render.
  const MAX_TILT = 2.2; // degrees; subtle enough to feel Apple, not toy
  const LIFT = 4; // px
  function handleMove(e){
    const card = e.target.closest('.card');
    if(!card) return;
    // Skip if hover is on an interactive descendant that already has its
    // own transform (buttons, inputs). Avoids compounding transforms.
    if(e.target.closest('button, input, select, textarea, a')) return;
    const rect = card.getBoundingClientRect();
    // Ignore very small cards — the tilt reads jittery on narrow surfaces
    if(rect.width < 260 || rect.height < 120) return;
    // Very tall cards (long result lists) swing by tens of pixels under perspective
    // tilt, which made the page slide away from the cursor mid-click. Skip them.
    if(rect.height > 700) return;
    const px = (e.clientX - rect.left) / rect.width  - 0.5; // -0.5..+0.5
    const py = (e.clientY - rect.top)  / rect.height - 0.5;
    card.style.setProperty('--tilt-y', (px *  MAX_TILT).toFixed(2) + 'deg');
    card.style.setProperty('--tilt-x', (py * -MAX_TILT).toFixed(2) + 'deg');
    card.style.setProperty('--lift', -LIFT + 'px');
    if(!card.dataset.tiltActive) card.dataset.tiltActive = '1';
  }
  function handleLeave(e){
    // mouseleave on the document fires with the document itself as target,
    // which has no closest().
    const card = e.target.closest && e.target.closest('.card');
    if(!card || !card.dataset.tiltActive) return;
    // Smoothly reset by removing the data attribute (which the CSS gates on)
    // and clearing the tilt props on the next frame so the transition runs
    // from the current tilted value back to identity.
    card.style.setProperty('--tilt-x', '0deg');
    card.style.setProperty('--tilt-y', '0deg');
    card.style.setProperty('--lift', '0px');
    setTimeout(() => { delete card.dataset.tiltActive; }, 380);
  }
  // Use passive listeners since we never call preventDefault
  document.addEventListener('mousemove', handleMove, {passive: true});
  document.addEventListener('mouseleave', handleLeave, true);
  document.addEventListener('mouseout', e => {
    const card = e.target.closest && e.target.closest('.card');
    if(card && !card.contains(e.relatedTarget)) handleLeave({target: card});
  }, {passive: true});
}

if(!reduceMotion){
  // Scroll parallax for the hero + giant grade letter. rAF-throttled and
  // gated on presence of the hero (skipped on watchlist/tools tabs where
  // there's no .report-hero to parallax).
  let ticking = false;
  function updateParallax(){
    const y = window.scrollY;
    // Different rates — the title moves faster than the letter beneath it,
    // creating a subtle stacked-depth feel (Apple product-page rhythm).
    document.body.style.setProperty('--parallax-hero',   Math.round(y * -0.18) + 'px');
    document.body.style.setProperty('--parallax-letter', Math.round(y * -0.08) + 'px');
    ticking = false;
  }
  function onScroll(){
    if(!ticking){ requestAnimationFrame(updateParallax); ticking = true; }
  }
  // Enable parallax only when a hero is actually on the page
  function armIfHero(){
    const has = !!document.querySelector('.report-hero') || !!document.querySelector('.grade-canvas');
    document.body.classList.toggle('parallax-active', has);
  }
  armIfHero();
  window.addEventListener('scroll', onScroll, {passive: true});
  // Re-arm whenever a search finishes (report added/removed from DOM)
  const resultsRootParallax = document.getElementById('results');
  if(resultsRootParallax){
    new MutationObserver(armIfHero).observe(resultsRootParallax, {childList: true, subtree: true});
  }
}
