// Plain English explanations for violation classes, statuses and DOB complaint codes.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ========== "Plain English" hover explanations (Case File design) ==========
// These back the hover/focus tooltips on the Violations and DOB Complaints
// sections. Every function returns a string, never renders HTML directly —
// callers esc() the result same as any other user-facing text.

function explainViolationClass(cls){
  switch(cls){
    case 'A': return 'Class A — non-hazardous. Cosmetic or minor issues, like peeling paint on a non-lead surface or a loose tile. The owner has up to 90 days to fix it.';
    case 'B': return 'Class B — hazardous. More serious than Class A: things like a missing smoke detector or inadequate lighting in a hallway. The owner has 30 days to fix it.';
    case 'C': return 'Class C — immediately hazardous. The most serious tier: no heat or hot water, pests, lead paint, no gas. Depending on the issue, the owner must fix it within 24 hours to 21 days.';
    default: return 'This violation doesn’t carry a hazard class — usually an administrative or paperwork issue (like a missing filing) rather than a physical condition in the building.';
  }
}

function explainViolationStatus(status){
  const s = (status || '').toLowerCase();
  if(s.includes('open')) return 'Still open on HPD’s books — as far as the public record shows, this hasn’t been resolved yet.';
  if(s.includes('dismiss')) return 'HPD closed this without penalty — usually because an inspector couldn’t confirm the issue, the owner successfully contested it, or it was issued in error.';
  if(s.includes('certif')) return 'The owner filed paperwork certifying the problem was fixed. HPD doesn’t always re-inspect to confirm — it’s the owner’s word on file, not a guaranteed re-inspection.';
  if(s.includes('clos') || s.includes('compl')) return 'Marked closed in HPD’s system. Exact reason varies by violation — see the raw record for full detail.';
  return `HPD status on file: “${status || 'unknown'}.”`;
}

// Keyword-matched plain-English gloss for the free-text violation description
// (novdescription). HPD's own wording is technically English but written in dense
// statute-citation style. We only translate patterns we're confident about — the
// fallback is honest about not knowing rather than guessing at a specific cause.
const VIOLATION_DESC_PATTERNS = [
  [[/LEAD/i, /PAINT/i], 'Lead paint hazard — a legally required protection, especially where young children live. Landlords of pre-1960 buildings must test and remediate peeling paint.'],
  [[/SMOKE\s*DETECT/i], 'Missing or non-working smoke detector.'],
  [[/CARBON MONOXIDE/i], 'Missing or non-working carbon monoxide detector.'],
  [[/HOT WATER/i], 'No hot water — legally required to be at least 120°F, year-round.'],
  [[/\bHEAT\b/i], 'No heat during the legally required heating season (Oct 1–May 31).'],
  [[/MOLD/i], 'Mold reported — often tied to an unaddressed leak elsewhere in the building.'],
  [[/ROACH|MICE|\bRAT|VERMIN|INFESTAT|PEST/i], 'Pest infestation (rodents or insects).'],
  [[/BED\s*BUG/i], 'Bedbugs reported.'],
  [[/WINDOW GUARD/i], 'Missing required window guards — a child-safety requirement in buildings where children 10 or younger live.'],
  [[/REGISTRATION STATEMENT/i], 'Paperwork violation — the owner’s required annual filing naming who owns/manages the building was missing or expired. Not about physical conditions.'],
  [[/ELEVATOR/i], 'Elevator condition or maintenance issue.'],
  [[/\bGAS\b/i], 'Gas line or appliance issue — treated seriously given the safety risk.'],
  [[/ELECTRIC/i], 'Electrical wiring or fixture issue.'],
  [[/PLASTER|CEILING|WALL/i], 'Wall, ceiling, or plaster condition — cracking, peeling, or water damage.'],
  [[/WATER DAMAGE|LEAK/i], 'Water leak or water damage reported.'],
  [[/FLOOR/i], 'Flooring condition issue.'],
  [[/DOOR|LOCK/i], 'Door or lock condition/security issue.']
];
function explainViolationDescription(desc, cls){
  const text = desc || '';
  for(const [tests, explanation] of VIOLATION_DESC_PATTERNS){
    if(tests.every(re => re.test(text))) return explanation;
  }
  // Honest fallback: don't guess at a cause we didn't pattern-match.
  return `HPD’s exact wording is shown at left. ${explainViolationClass(cls)}`;
}

// Renter-oriented gloss for the most commonly seen DOB complaint codes — not
// exhaustive (DOB has ~150 codes). Falls back to the existing plain-language
// label from DOB_COMPLAINT_CATEGORIES plus a note on how DOB complaints work.
const DOB_COMPLAINT_EXPLANATIONS = {
  '73':'A complaint that the building’s exterior, roof, or structure isn’t being kept up — think crumbling façade or deferred repairs, not conditions inside a unit.',
  '28':'Someone reported a structural safety concern serious enough to flag possible collapse risk. DOB inspects and closes complaints that turn out unfounded, so “received” isn’t the same as “confirmed.”',
  '05':'Construction, alteration, or demolition work was reported happening without the permit the city requires for that kind of work.',
  '11':'Demolition work reported happening without a permit.',
  '53':'A vent or exhaust system (kitchen, bathroom, boiler) was reported as installed incorrectly or without the required permit.',
  '04':'Construction or repair work reported happening outside the hours the city allows without a special after-hours permit — usually a noise complaint, not a safety one.',
  '31':'The space may be used in a way that doesn’t match what the building’s certificate of occupancy allows — e.g. commercial space used residentially, or more units than permitted.',
  '32':'The building isn’t being used in the way its certificate of occupancy specifies.',
  '48':'A unit or space is reportedly being used residentially without the required approval.',
  '45':'A space was reportedly converted to a use (e.g. more units, a different occupancy type) without the required approval.',
  '37':'An exit is reported blocked, locked, or otherwise not usable — a fire-safety concern.',
  '39':'The building reportedly lacks a required second way out in case of fire.',
  '52':'The building’s sprinkler system was reported as inadequate for its size or use.',
  '62':'An elevator was reported in a dangerous condition or with an open shaft — treated as urgent.',
  '63':'An elevator was reported broken or out of service.',
  '65':'A gas line or hookup was reported illegal or defective — treated seriously given the safety risk.',
  '56':'A boiler was reported producing fumes, smoke, or carbon monoxide — treated as urgent.',
  '58':'A boiler was reported defective or operating without the required permit.',
  '84':'The building’s façade was reported cracking or deteriorating.',
  '94':'Plumbing was reported defective, leaking, or not maintained.',
  '10':'Debris or part of the building was reported at risk of falling.',
  '40':'Part of the building was reported actively falling.',
  '41':'Part of the building was reported at risk of falling.',
  '29':'The building was reported vacant and unsecured — open to trespass or hazard.',
  '77':'The building was reported not accessible to people with disabilities, as required by law.',
  '1A':'Commercial space was reportedly converted to residential units without the required approval.',
  '4A':'The building was reported operating illegal hotel-style short-term rentals in a residential building.'
};
function explainDobComplaint(code, plainLabel){
  const specific = DOB_COMPLAINT_EXPLANATIONS[code];
  if(specific) return specific;
  const label = plainLabel || 'this category';
  return `Filed with DOB as “${label}.” DOB inspects and closes complaints that turn out unfounded, so a complaint on file isn’t proof of a real problem — check the status and inspection date.`;
}
function explainDobStatus(status){
  return isClosed(status)
    ? 'DOB marked this complaint closed. That can mean the issue was fixed, or that an inspector found nothing to act on — see the disposition in the row detail for which.'
    : 'Still open on DOB’s books — as far as the public record shows, this hasn’t been inspected or resolved yet.';
}

// One tooltip element per case-file card, appended INSIDE .case-file-card so it
// inherits that card's --cf-* custom properties (they don't exist outside that
// subtree — appending elsewhere leaves the tooltip transparent/invisible, a bug
// this exact pattern hit once already). position:fixed still places it relative
// to the viewport regardless of DOM nesting, so this only affects which tokens
// it can see, not where it visually lands.
function mountCaseFileTooltips(cardEl){
  if(!cardEl || cardEl.querySelector('.cf-tip')) return; // already mounted
  const tip = document.createElement('div');
  tip.className = 'cf-tip';
  tip.setAttribute('role', 'tooltip');
  cardEl.appendChild(tip);

  function place(el){
    const r = el.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(r.left, window.innerWidth - 296)) + 'px';
    tip.style.top = (r.top - 8) + 'px';
    tip.style.transform = 'translateY(-100%)';
  }
  function show(el){
    tip.textContent = el.dataset.explain || '';
    place(el);
    tip.classList.add('show');
  }
  function hide(){ tip.classList.remove('show'); }

  // Delegate from the card root so terms added later (e.g. after a year-filter
  // re-render) are picked up without re-binding listeners.
  cardEl.addEventListener('mouseover', e => { const t = e.target.closest('.cf-term'); if(t) show(t); });
  cardEl.addEventListener('mouseout', e => { const t = e.target.closest('.cf-term'); if(t) hide(); });
  cardEl.addEventListener('focusin', e => { const t = e.target.closest('.cf-term'); if(t) show(t); });
  cardEl.addEventListener('focusout', e => { const t = e.target.closest('.cf-term'); if(t) hide(); });
}

const STREET_TYPE_MAP = {
  AVE:'AVENUE', BLVD:'BOULEVARD', RD:'ROAD', DR:'DRIVE', PL:'PLACE', LN:'LANE',
  CT:'COURT', PKWY:'PARKWAY', SQ:'SQUARE', EXPY:'EXPRESSWAY', HWY:'HIGHWAY',
  TER:'TERRACE', TPKE:'TURNPIKE', CIR:'CIRCLE', PLZ:'PLAZA', ST:'STREET'
};
const DIR_MAP = {N:'NORTH', S:'SOUTH', E:'EAST', W:'WEST'};

// Normalize a street name into search tokens matching NYC dataset conventions
// (e.g. "W 113th St" -> ["WEST","113","STREET"])
function streetTokens(input){
  if(!input) return [];
  // City data has no apostrophes: "ST MARKS PLACE". Address suggestions also spell some
  // streets in ways it never does: "B'WAY", "GD CONCOURSE".
  let s = input.toUpperCase().trim().replace(/[.'’‘]/g,'')
    .replace(/\bBWA?Y\b/g, 'BROADWAY').replace(/\b(GD|GR) CONCOURSE\b/g, 'GRAND CONCOURSE');
  let words = s.split(/\s+/).filter(Boolean);
  words = words.map((w,i) => (i===0 && DIR_MAP[w]) ? DIR_MAP[w] : w);
  words = words.map((w,i) => {
    const m = w.match(/^(\d+)(ST|ND|RD|TH)$/);
    return m ? m[1] : w;
  });
  if(words.length){
    const last = words[words.length-1];
    if(STREET_TYPE_MAP[last]) words[words.length-1] = STREET_TYPE_MAP[last];
  }
  return words.filter(Boolean);
}
