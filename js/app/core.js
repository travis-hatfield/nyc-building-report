// Shared state and small helpers: escaping, dates, year filtering and grading, the global year control.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// Cache for storing dataset rows to avoid storing large JSON in HTML attributes
const datasetRowsCache = {};
// Set fresh on every runSearch() to that search's own loadDatasetSection closure
// (which captures that search's ctx/resultsByKey) — the single delegated retry
// click handler below always calls whichever one is current.
let currentLoadDatasetSection = null;

// Firebase auth/sync state — declared here (not in accounts.js where it's populated)
// because persistWatchlist() reads fbUser on every call, including one that runs while
// watchlist.js loads, before accounts.js has run. Declared later, that early read would
// throw ReferenceError.
let fbAuth = null, fbDb = null, fbUser = null, fbDocRef = null, fbAuthMod = null, fbFsMod = null;

// ---------- Helpers ----------
function soql(s){ return String(s).replace(/'/g, "''"); }
function esc(s){
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
function fmtDate(d){
  if(!d) return '—';
  const dt = new Date(d);
  if(isNaN(dt)) return esc(d);
  return dt.toLocaleDateString('en-US',{year:'numeric',month:'short',day:'numeric'});
}
function isClosed(status){ return /clos/i.test(status || ''); }

// ========== Year filtering & grading helpers ==========
function getYear(dateString){
  if(!dateString) return null;
  const dt = new Date(dateString);
  if(isNaN(dt)) return null;
  return dt.getFullYear();
}

function getYearRange(rows){
  const years = rows.map(r => getYear(r.novissueddate||r.inspectiondate)).filter(y => y);
  if(!years.length) return {min: new Date().getFullYear(), max: new Date().getFullYear()};
  return {min: Math.min(...years), max: Math.max(...years)};
}
// Same idea as getYearRange, but for sections keyed off a single arbitrary date field
// (e.g. DOB complaints' date_entered) instead of the violations-specific fields.
function getYearRange2(rows, dateField){
  const years = rows.map(r => getYear(r[dateField])).filter(y => y);
  if(!years.length) return {min: new Date().getFullYear(), max: new Date().getFullYear()};
  return {min: Math.min(...years), max: Math.max(...years)};
}

// ---------- Global "apply this year cutoff to every section" control ----------
// A fixed, generous range rather than computed from every dataset's own min/max
// — those vary a lot (311 goes back to 2010, DOB permits/evictions barely go
// back past 2017) and trying to union them just to build one dropdown isn't
// worth the complexity. 2010 comfortably covers every dataset this app uses.
const GLOBAL_YEAR_FLOOR = 2010;
function buildGlobalYearOptionsHtml(){
  const currentYear = new Date().getFullYear();
  let html = '<option value="">Every section\'s full history</option>';
  for(let y = currentYear; y >= GLOBAL_YEAR_FLOOR; y--){
    html += `<option value="${y}">${y} onwards</option>`;
  }
  return html;
}

// Every per-section year <select> only offers the years that section's own
// data actually spans (e.g. a building with violations since 2016 has no
// "2012" option). Applying one global year to all of them means picking each
// select's closest sensible option rather than a value that may not exist:
// exact match if available, otherwise the nearest year at or before the
// target, otherwise (target is earlier than anything on file) that section's
// own earliest option — which already shows its complete history, the closest
// thing to "as early as possible" that section can offer.
function closestYearOption(select, targetYear){
  const values = Array.from(select.options).map(o => parseInt(o.value)).filter(v => !isNaN(v));
  if(!values.length) return null;
  if(values.includes(targetYear)) return targetYear;
  const atOrBefore = values.filter(v => v <= targetYear);
  if(atOrBefore.length) return Math.max(...atOrBefore);
  return Math.min(...values); // target is earlier than this section's data even starts
}

function applyGlobalYearFilter(targetYear){
  const selects = document.querySelectorAll('#violationYearFilter, #dobYearFilter, select[data-year-scope]');
  selects.forEach(sel => {
    const nextValue = targetYear === null ? Math.min(...Array.from(sel.options).map(o => parseInt(o.value)).filter(v => !isNaN(v)))
                                           : closestYearOption(sel, targetYear);
    if(nextValue === null || isNaN(nextValue)) return;
    if(parseInt(sel.value) === nextValue) return; // already there — skip the redundant re-render
    sel.value = String(nextValue);
    sel.dispatchEvent(new Event('change', {bubbles:true}));
  });
}

function calculateGrade(violations){
  // A-F grading based on total violations, open status, and severity
  const total = violations.length;
  const open = violations.filter(r=>r.violationstatus==='Open').length;
  const classC = violations.filter(r=>r.class==='C').length;
  const classB = violations.filter(r=>r.class==='B').length;

  // Scoring: higher score = worse grade
  let score = 0;
  score += Math.min(total, 50) * 0.5; // 0-25 points for total violations (cap at 50)
  score += open * 3; // 3 points per open violation
  score += classC * 5; // 5 points per Class C (most serious)
  score += classB * 2; // 2 points per Class B

  // Convert score to letter grade
  if(score === 0) return 'A';
  if(score <= 5) return 'A';
  if(score <= 12) return 'B';
  if(score <= 25) return 'C';
  if(score <= 40) return 'D';
  return 'F';
}

// Inline form error in place of a blocking alert(): marks the field invalid,
// shows the message under it (role="alert", so screen readers read it), and
// focuses it. Cleared as soon as the field changes.
function formError(input, message){
  if(!input){ alert(message); return; }
  const id = `${input.id}-error`;
  let msg = document.getElementById(id);
  if(!msg){
    msg = document.createElement('div');
    msg.id = id;
    msg.className = 'form-error';
    msg.setAttribute('role', 'alert');
    // Inside the field's own box, so it doesn't become a new cell of the form grid.
    const field = input.closest('.field');
    if(field) field.appendChild(msg); else input.insertAdjacentElement('afterend', msg);
  }
  msg.textContent = message;
  input.setAttribute('aria-invalid', 'true');
  input.setAttribute('aria-describedby', id);
  input.focus();
  const clear = () => {
    msg.remove();
    input.removeAttribute('aria-invalid');
    input.removeAttribute('aria-describedby');
  };
  input.addEventListener('input', clear, {once:true});
  input.addEventListener('change', clear, {once:true});
}
