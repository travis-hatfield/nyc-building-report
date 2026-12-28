// Building grade, livability score and the red-flags summary.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Building Grade: NYC-restaurant-style A–F letter grade from the same data ----------
// Transparent, hand-weighted scoring (not a black box) — the point is a fast, familiar
// gut-check, not a precise ranking. Every deduction is shown in the "why" breakdown.
const GRADED_DATASETS = ['violations', 'bedbugs', 'dobComplaints', 'evictions', 'threeOneOne'];

// Counts are weighed per apartment: ten violations mean more in a 6-unit walk-up than in
// a 300-unit tower. 20 apartments is the neutral size; unknown sizes are left unweighted.
function sizeFactor(units){
  return units > 0 ? Math.min(1.5, Math.max(0.15, 20 / units)) : 1;
}

// A key missing from byKey is a dataset that failed to load, which is not the same as a
// clean record. Returns status:
//   'ok'        graded; `missing` lists any one dataset that didn't load
//   'failed'    too much didn't load to grade (grade '', score null)
//   'norecords' everything loaded but nothing matched the address (grade '', score null)
function computeBuildingGrade(byKey, property){
  const rowsOf = key => (byKey[key] && byKey[key].rows) || [];
  const missingKeys = GRADED_DATASETS.filter(k => !byKey[k]);
  const missing = missingKeys.map(k => DATASETS.find(d => d.key === k).label);
  const units = (property && property.units) || null;
  const ungraded = status => ({score:null, grade:'', notes:[], reasons:[], status, missing, units});
  if(missingKeys.includes('violations') || missingKeys.length > 1) return ungraded('failed');
  if(!Object.values(byKey).some(d => d && d.rows && d.rows.length)) return ungraded('norecords');

  let score = 100;
  const notes = [];
  const reasons = []; // same deductions, structured for the grade card's reason list
  const deduct = (amount, reason) => {
    amount = Math.round(amount * 10) / 10;
    if(amount <= 0) return;
    score -= amount;
    notes.push(`−${amount} — ${reason}`);
    reasons.push({points: amount, text: reason});
  };
  const f = sizeFactor(units);

  const violations = rowsOf('violations').filter(r => r.violationstatus === 'Open');
  const openC = violations.filter(r => r.class === 'C').length;
  const openB = violations.filter(r => r.class === 'B').length;
  const openA = violations.filter(r => r.class === 'A').length;
  deduct(Math.min(openC*3*f, 30), `${openC} open Class C violation${openC===1?'':'s'} (immediately hazardous)`);
  deduct(Math.min(openB*1.5*f, 15), `${openB} open Class B violation${openB===1?'':'s'} (hazardous)`);
  deduct(Math.min(openA*0.5*f, 5), `${openA} open Class A violation${openA===1?'':'s'} (non-hazardous)`);

  const latestBedbug = rowsOf('bedbugs')[0]; // fetched newest-filing-first
  if(latestBedbug && Number(latestBedbug.infested_dwelling_unit_count) > 0){
    deduct(15, `bedbugs reported in the most recent filing (${fmtDate(latestBedbug.filing_date)})`);
  }

  const openDob = rowsOf('dobComplaints').filter(r => !isClosed(r.status)).length;
  deduct(Math.min(openDob*f, 10), `${openDob} open DOB complaint${openDob===1?'':'s'}`);

  const evictions = rowsOf('evictions').length;
  deduct(Math.min(evictions*8*f, 24), `${evictions} executed eviction${evictions===1?'':'s'}`);

  const threeOneOne = rowsOf('threeOneOne').length;
  deduct(Math.min((threeOneOne*f - 10)*0.3, 10), `elevated 311 volume (${threeOneOne} requests on record)`);

  score = Math.max(0, Math.min(100, Math.round(score)));
  reasons.sort((a, b) => b.points - a.points);
  return {score, grade: scoreToGrade(score), notes, reasons, status:'ok', missing, units};
}

// Only a grade built from every dataset is worth saving or celebrating.
const isFullGrade = g => !!g && !!g.grade && !g.missing.length;

// The sentence under the grade, including why there isn't one.
function gradeBlurb(g){
  if(g.status === 'failed') return `Not enough data to rate this building. ${listWords(g.missing)} didn't load, so a grade could hide real problems. Use Retry in ${g.missing.length === 1 ? 'that section' : 'those sections'} below, or search again in a minute.`;
  if(g.status === 'norecords') return 'No city records matched this address, so there is nothing to rate. Check the house number, street and borough. Small one and two family homes often have no records.';
  const base = {
    A: g.reasons.length ? 'Very little on record against this building.' : 'No open violations, no evictions on file, no current bedbug reports.',
    B: 'Mostly clean, but a couple signals worth reading below.',
    C: 'Some issues on record — worth reviewing the sections below before signing.',
    D: 'Multiple risk signals — read the full report carefully.',
    F: 'Serious signals on record. Reconsider or verify very carefully.'
  }[g.grade];
  return g.missing.length ? `${base} ${listWords(g.missing)} didn't load, so the real grade may be lower.` : base;
}
function listWords(xs){
  return xs.length < 2 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`;
}

// Purely flavor text, no bearing on the actual score — a little personality on
// what is otherwise a wall of public-records data.
const GRADE_TAGLINES = {
  A: 'Certified drama-free. This building could win an award. 🏆',
  B: 'Solid. A few footnotes, nothing scandalous. 👍',
  C: "It's... fine. Ask a couple extra questions at the viewing. 🤔",
  D: "There's a story here. Bring popcorn — and maybe a lawyer's number. 🍿",
  F: 'Main-character energy, for all the wrong reasons. 🚩'
};

function renderGradeBadge(gradeInfo){
  const {score, grade, notes} = gradeInfo;
  if(!grade) return '';
  const summary = notes.length
    ? `<ul>${notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul>`
    : '<p>No deductions — nothing in the public record pulled the score down.</p>';
  return `<details class="grade-wrap">
      <summary class="grade-badge grade-${grade}"><span class="letter">${grade}</span> Building Grade (${score}/100)</summary>
      <span class="grade-tagline">${esc(GRADE_TAGLINES[grade] || '')}</span>
      <div class="grade-explain">${summary}</div>
    </details>`;
}

// Top deductions as a short list for the grade card, biggest first.
function renderGradeReasons(gradeInfo, max = 4){
  if(!gradeInfo.grade) return '';
  const reasons = (gradeInfo.reasons || []).slice(0, max);
  const sized = gradeInfo.units
    ? `<p class="grade-size-note">Weighed for a building with ${gradeInfo.units.toLocaleString()} apartment${gradeInfo.units === 1 ? '' : 's'}.</p>` : '';
  if(!reasons.length) return gradeInfo.missing.length ? '' : '<p class="grade-reasons-clean">Nothing in the public record pulled this score down.</p>';
  const fmt = n => Number.isInteger(n) ? n : n.toFixed(1);
  const more = (gradeInfo.reasons.length > max) ? `<li class="grade-reason-more">+${gradeInfo.reasons.length - max} smaller deduction${gradeInfo.reasons.length - max === 1 ? '' : 's'}</li>` : '';
  return `<ul class="grade-reasons" aria-label="What lowered the score">${reasons.map(r =>
    `<li><span class="grade-reason-pts">−${fmt(r.points)}</span><span>${esc(r.text.charAt(0).toUpperCase() + r.text.slice(1))}</span></li>`).join('')}${more}</ul>${sized}`;
}

// ---------- Livability Score: composite 0-100 across 6 weighted categories ----------
// Same "transparent, hand-weighted, show every deduction" philosophy as the
// Building Grade above, just rolled up across everything the report already
// knows plus the transit/amenity data fetched for the Nearby-style lookups.
// Weights mirror the standard livability-index shape (building health and
// safety weighted highest — they affect daily life the most directly).
const LIVABILITY_WEIGHTS = {
  buildingHealth: {weight:0.30, label:'Building Health', icon:'🏢'},
  safety:         {weight:0.25, label:'Safety',          icon:'🛡️'},
  transit:        {weight:0.15, label:'Transit',         icon:'🚇'},
  amenities:      {weight:0.15, label:'Amenities',       icon:'🌳'},
  noise:          {weight:0.10, label:'Noise & Nuisance',icon:'🔊'},
  wellness:       {weight:0.05, label:'Wellness',        icon:'🧘'}
};

function computeLivabilityScore(gradeData, coordsData){
  const {gradeInfo, resultsByKey} = gradeData;
  const rowsOf = key => (resultsByKey[key] && resultsByKey[key].rows) || [];
  const cats = {};
  const mk = (key, score, notes) => {
    cats[key] = {...LIVABILITY_WEIGHTS[key], score: score === null ? null : Math.max(0, Math.min(100, Math.round(score))), notes: notes || []};
  };
  const loaded = key => !!resultsByKey[key];

  // Building Health — reuse the existing Building Grade score as-is; it's
  // already a transparent 0-100 built from the exact same HPD/DOB/eviction/
  // 311 records, no reason to recompute it a second way.
  mk('buildingHealth', gradeInfo.score, [!gradeInfo.grade ? 'Not enough city records loaded to rate the building, so this is left out of the score.' : `Same 0-100 score as the Building Grade above (${gradeInfo.grade}) — see its breakdown for every deduction.`]);

  // Safety — starts at 100, deducted for NYPD complaint volume and traffic
  // crash severity within a small radius (same snapshots already fetched
  // for the Transit & Safety card).
  let safety = 100; const safetyNotes = [];
  const coordsAvailable = coordsData !== 'unavailable';
  if(coordsAvailable && coordsData.crimeResult.status === 'fulfilled'){
    const {counts, radiusMiles} = coordsData.crimeResult.value;
    const total = counts.FELONY + counts.MISDEMEANOR + counts.VIOLATION;
    const d = Math.min(total * 1.2, 50);
    safety -= d;
    safetyNotes.push(`−${Math.round(d)} — ${total} NYPD complaint${total===1?'':'s'} within ~${radiusMiles} mi (last 180 days)`);
  } else {
    safetyNotes.push('Crime data unavailable for this address.');
  }
  if(coordsAvailable && coordsData.crashResult.status === 'fulfilled'){
    const {crashes, injured, killed, radiusMiles} = coordsData.crashResult.value;
    const d = Math.min(crashes*1.5 + injured*4 + killed*15, 30);
    if(d > 0) safety -= d;
    if(crashes > 0) safetyNotes.push(`−${Math.round(d)} — ${crashes} traffic crash${crashes===1?'':'es'} within ~${radiusMiles} mi (${injured} injured, ${killed} killed, last 180 days)`);
  }
  // With no crime data the number would read as "safe", so leave the category out.
  const crimeOk = coordsAvailable && coordsData.crimeResult.status === 'fulfilled';
  mk('safety', crimeOk ? safety : null, safetyNotes);

  // Transit — starts near zero, adds points for proximity to subway, bus,
  // and Citi Bike. A building with none nearby scores low; one within a
  // couple blocks of a subway entrance maxes it out on that factor alone.
  let transit = 15; const transitNotes = [`+15 — base score`];
  if(coordsAvailable && coordsData.subwayResult.status === 'fulfilled' && coordsData.subwayResult.value.length){
    const d = coordsData.subwayResult.value[0].miles;
    const pts = d<=0.15 ? 40 : d<=0.3 ? 32 : d<=0.5 ? 22 : d<=0.75 ? 12 : 5;
    transit += pts;
    transitNotes.push(`+${pts} — nearest subway ${walkTimeLabel(d)}`);
  } else {
    transitNotes.push('+0 — no subway station found nearby');
  }
  if(coordsAvailable && coordsData.amenityResult.status === 'fulfilled'){
    const {busStops, citibike} = coordsData.amenityResult.value;
    if(busStops.length){
      const d = busStops[0].miles;
      const pts = d<=0.1 ? 25 : d<=0.25 ? 18 : d<=0.4 ? 10 : 4;
      transit += pts;
      transitNotes.push(`+${pts} — nearest bus stop ${walkTimeLabel(d)}`);
    } else {
      transitNotes.push('+0 — no mapped bus stop within 0.5 mi');
    }
    if(citibike.length){
      const d = citibike[0].miles;
      const pts = d<=0.15 ? 20 : d<=0.3 ? 12 : d<=0.5 ? 6 : 2;
      transit += pts;
      transitNotes.push(`+${pts} — nearest Citi Bike dock ${walkTimeLabel(d)}`);
    } else {
      transitNotes.push('+0 — no bike-share dock within 0.5 mi');
    }
  }
  const transitOk = coordsAvailable && (coordsData.subwayResult.status === 'fulfilled' || coordsData.amenityResult.status === 'fulfilled');
  mk('transit', transitOk ? transit : null, transitOk ? transitNotes : ['Transit data unavailable for this address.']);

  // Amenities — starts near zero, adds points for parks and groceries
  // within 0.5 mi (each additional one worth less, capped, so one park a
  // block away doesn't get outweighed by five convenience-adjacent hits).
  let amenities = 20; const amenNotes = [`+20 — base score`];
  if(coordsAvailable && coordsData.amenityResult.status === 'fulfilled'){
    const {parksCount, groceryCount} = coordsData.amenityResult.value;
    const parkPts = Math.min(parksCount*10, 30);
    const groceryPts = Math.min(groceryCount*8, 30);
    amenities += parkPts + groceryPts;
    amenNotes.push(`+${parkPts} — ${parksCount} park${parksCount===1?'':'s'}/garden${parksCount===1?'':'s'} within 0.5 mi`);
    amenNotes.push(`+${groceryPts} — ${groceryCount} grocery store${groceryCount===1?'':'s'} within 0.5 mi`);
  } else {
    amenNotes.push('Amenity data unavailable for this address.');
  }
  const amenOk = coordsAvailable && coordsData.amenityResult.status === 'fulfilled';
  mk('amenities', amenOk ? amenities : null, amenOk ? amenNotes : ['Amenity data unavailable for this address.']);

  // Noise & Nuisance — starts at 100, deducted for 311 noise-category
  // complaints on file for this address and nearby active construction
  // permits (both datasets the report already fetched).
  let noise = 100; const noiseNotes = [];
  const noiseComplaints = rowsOf('threeOneOne').filter(r => /noise/i.test(r.complaint_type || '')).length;
  const totalComplaints = rowsOf('threeOneOne').length;
  if(noiseComplaints > 0){
    const d = Math.min(noiseComplaints*2, 40);
    noise -= d;
    noiseNotes.push(`−${Math.round(d)} — ${noiseComplaints} noise-category 311 complaint${noiseComplaints===1?'':'s'} on file for this address`);
  } else if(totalComplaints === 0){
    noiseNotes.push('No 311 complaints on file for this address.');
  } else {
    noiseNotes.push('No noise-category 311 complaints among those on file.');
  }
  const recent = d => d && Date.now() - new Date(d) < 730 * 86400000;
  const permitsNearby = rowsOf('permits').filter(r => recent(r.latest_action_date)).length
    + rowsOf('dobNow').filter(r => recent(r.issued_date) || isActivePermit(r)).length;
  if(permitsNearby > 0){
    const d = Math.min(permitsNearby*3, 20);
    noise -= d;
    noiseNotes.push(`−${Math.round(d)} — ${permitsNearby} construction permit${permitsNearby===1?'':'s'} here in the last two years`);
  }
  mk('noise', loaded('threeOneOne') ? noise : null, loaded('threeOneOne') ? noiseNotes : ["311 requests didn't load, so noise couldn't be checked."]);

  // Wellness — the lowest-weighted, softest category: a "third places" proxy
  // (coffee shops + bars/nightlife within 0.5 mi, i.e. places to informally
  // spend time near home) rather than anything resembling air-quality or
  // sensory-environment sensor data, which the report doesn't have a source
  // for. Deliberately conservative given how thin the signal is.
  let wellness = 50; const wellNotes = [`+50 — base score`];
  if(coordsAvailable && coordsData.amenityResult.status === 'fulfilled'){
    const {thirdPlacesCount} = coordsData.amenityResult.value;
    const pts = Math.min(thirdPlacesCount*5, 40);
    wellness += pts;
    wellNotes.push(`+${pts} — ${thirdPlacesCount} coffee shop${thirdPlacesCount===1?'':'s'}/bar${thirdPlacesCount===1?'':'s'} within 0.5 mi (a rough "third places" proxy — no air-quality or sensory-environment data source is wired up yet)`);
  } else {
    wellNotes.push('Third-places data unavailable for this address.');
  }
  mk('wellness', amenOk ? wellness : null, amenOk ? wellNotes : ['Third-places data unavailable for this address.']);

  // Average over the categories that have data; with under half the weight there is no score.
  const known = Object.values(cats).filter(c => c.score !== null);
  const weight = known.reduce((sum, c) => sum + c.weight, 0);
  const overall = weight >= 0.5 ? Math.round(known.reduce((sum, c) => sum + c.score * c.weight, 0) / weight) : null;
  const grade = overall === null ? '' : scoreToGrade(overall);
  return {overall, grade, categories: cats};
}

function renderLivabilityScore(result){
  const {overall, grade, categories} = result;
  const skipped = Object.values(categories).filter(c => c.score === null).map(c => c.label);
  const bandLabel = overall===null ? 'Not enough data loaded for a score'
    : overall>=90 ? 'Excellent conditions with minimal issues'
    : overall>=75 ? 'Good conditions with minor concerns'
    : overall>=60 ? 'Average conditions with notable issues'
    : 'Significant concerns across multiple factors';
  const overallGauge = scoreRingSvg(overall || 0, 108, 10, `
      <text x="54" y="49" text-anchor="middle" class="gauge-letter" font-size="30" fill="var(--text)">${grade || '?'}</text>
      <text x="54" y="70" text-anchor="middle" class="gauge-num" font-size="13">${overall ?? '–'}/100</text>
    `, overall===null ? bandLabel : `Livability score ${overall} out of 100, grade ${grade}`);
  const catsHtml = Object.entries(categories).map(([key, c]) => {
    const catGrade = c.score === null ? 'none' : scoreToGrade(c.score);
    const gauge = scoreRingSvg(c.score || 0, 68, 7, `
        <text x="34" y="39" text-anchor="middle" class="gauge-num" font-size="17">${c.score ?? '–'}</text>
      `, c.score === null ? `${c.label}: no data` : `${c.label}: ${c.score} out of 100`);
    return `
      <div class="livability-cat score-gauge grade-${catGrade}" role="button" tabindex="0" aria-expanded="false">
        ${gauge}
        <div class="cat-label">${c.icon} ${esc(c.label)}</div>
        <div class="cat-weight">weight ${Math.round(c.weight*100)}%</div>
        <div class="cat-notes"><ul>${c.notes.map(n=>`<li>${esc(n)}</li>`).join('')}</ul></div>
      </div>`;
  }).join('');
  return `
      <div style="display:flex; align-items:center; gap:18px; flex-wrap:wrap; margin-bottom:4px;">
        <div class="score-gauge grade-${grade || 'none'}">${overallGauge}</div>
        <div>
          <div style="font-weight:700; font-size:1.05rem;">Livability Score</div>
          <div class="grade-tagline" style="display:block;">${esc(bandLabel)}${skipped.length && overall !== null ? `. Left out, no data: ${esc(listWords(skipped))}` : ''}</div>
        </div>
      </div>
      <p class="hint" style="margin:10px 0 4px;">One weighted score combining the six categories below — Building Health and Safety count most, Wellness least. Click (or tap) any category to see exactly what it added or deducted and why. Every input is a public/open dataset the rest of this report already links to; nothing here is a black box.</p>
      <div class="livability-grid">${catsHtml}</div>
    `;
}
function scoreToGrade(score){
  return score>=90 ? 'A' : score>=75 ? 'B' : score>=60 ? 'C' : score>=40 ? 'D' : 'F';
}

// A little celebration for the best outcome a search can turn up — purely
// decorative, no functional purpose. Respects prefers-reduced-motion, and
// costs nothing when it doesn't fire (no canvas, no library — a handful of
// absolutely-positioned spans that remove themselves after the animation).
function fireConfetti(anchorEl){
  if(!anchorEl) return;
  if(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const colors = ['#5b8cff', '#22d3ee', '#a78bfa', '#4caf7d', '#e6b95c'];
  const rect = anchorEl.getBoundingClientRect();
  const originX = rect.left + window.scrollX + rect.width / 2;
  const originY = rect.top + window.scrollY + rect.height / 2;
  const container = document.createElement('div');
  container.className = 'confetti-burst';
  document.body.appendChild(container);
  const PIECES = 26;
  for(let i = 0; i < PIECES; i++){
    const piece = document.createElement('span');
    piece.className = 'confetti-piece';
    const angle = Math.random() * Math.PI * 2;
    const distance = 70 + Math.random() * 110;
    piece.style.setProperty('--dx', `${Math.cos(angle) * distance}px`);
    piece.style.setProperty('--dy', `${Math.sin(angle) * distance - 30}px`);
    piece.style.setProperty('--rot', `${Math.random() * 720 - 360}deg`);
    piece.style.left = `${originX}px`;
    piece.style.top = `${originY}px`;
    piece.style.background = colors[i % colors.length];
    piece.style.animationDelay = `${Math.random() * 0.15}s`;
    container.appendChild(piece);
  }
  setTimeout(() => container.remove(), 1700);
}

// ---------- Red flags: roll findings from every dataset into one summary ----------
// Thresholds are deliberately conservative "worth a look" signals, not proof of anything.
function computeRedFlags(byKey){
  const rowsOf = key => (byKey[key] && byKey[key].rows) || [];
  const landingOf = key => DATASETS.find(d => d.key === key).landing;
  const flags = [];

  const openViolations = rowsOf('violations').filter(r => r.violationstatus === 'Open');
  const classC = openViolations.filter(r => r.class === 'C');
  if(openViolations.length){
    flags.push({
      icon:'⚠️', anchor:'sec-violations', source:landingOf('violations'),
      text:`${openViolations.length} open HPD housing code violation${openViolations.length===1?'':'s'}` +
        (classC.length ? `, including ${classC.length} Class C (most serious).` : '.')
    });
  }

  const latestBedbug = rowsOf('bedbugs')[0]; // fetched newest-filing-first
  if(latestBedbug && Number(latestBedbug.infested_dwelling_unit_count) > 0){
    flags.push({
      icon:'🐛', anchor:'sec-bedbugs', source:landingOf('bedbugs'),
      text:`Most recent bedbug filing (${fmtDate(latestBedbug.filing_date)}) reported ${latestBedbug.infested_dwelling_unit_count} infested unit(s).`
    });
  }

  const openDob = rowsOf('dobComplaints').filter(r => !isClosed(r.status));
  if(openDob.length){
    flags.push({
      icon:'🏗️', anchor:'sec-dobComplaints', source:landingOf('dobComplaints'),
      text:`${openDob.length} open/non-closed DOB complaint${openDob.length===1?'':'s'}.`
    });
  }

  const evictions = rowsOf('evictions');
  if(evictions.length){
    flags.push({
      icon:'📦', anchor:'sec-evictions', source:landingOf('evictions'),
      text:`${evictions.length} executed eviction${evictions.length===1?'':'s'} on record at this address.`
    });
  }

  const harassment = rowsOf('litigation').filter(hasHarassmentFinding).length;
  const openCases = rowsOf('litigation').filter(isOpenCase).length;
  if(harassment || openCases){
    const parts = [];
    if(harassment) parts.push(`${harassment} Housing Court finding${harassment===1?'':'s'} of tenant harassment`);
    if(openCases) parts.push(`${openCases} open Housing Court case${openCases===1?'':'s'}`);
    flags.push({icon:'⚖️', anchor:'sec-litigation', source:landingOf('litigation'), text:`${parts.join(' and ')}.`});
  }

  const threeOneOne = rowsOf('threeOneOne');
  if(threeOneOne.length >= 15){
    flags.push({
      icon:'📞', anchor:'sec-threeOneOne', source:landingOf('threeOneOne'),
      text:`${threeOneOne.length} 311 service requests on record for this address.`
    });
  }

  const hpdComplaints = rowsOf('hpdComplaints');
  if(hpdComplaints.length >= 15){
    flags.push({
      icon:'🛠️', anchor:'sec-hpdComplaints', source:landingOf('hpdComplaints'),
      text:`${hpdComplaints.length} HPD housing complaints on record.`
    });
  }

  return flags;
}

// The datasets computeRedFlags reads that didn't load, by label.
function uncheckedFlagSources(byKey){
  return [...GRADED_DATASETS, 'hpdComplaints', 'litigation'].filter(k => !byKey[k])
    .map(k => DATASETS.find(d => d.key === k).label);
}

function renderRedFlags(flags, daysOnMarket, byKey){
  const unchecked = uncheckedFlagSources(byKey);
  const matched = Object.values(byKey).some(d => d.rows.length);
  const parts = [];
  if(unchecked.length) parts.push(`<p class="err" style="margin:0 0 10px;">⚠ Couldn't check ${esc(listWords(unchecked))}, so there may be problems that aren't listed here.</p>`);
  if(daysOnMarket){
    const long = Number(daysOnMarket) >= 45;
    parts.push(`<p class="${long?'err':'muted'}" style="margin:0 0 10px;">${
        long
          ? `⏳ Listed for ${esc(daysOnMarket)} days — longer than a typical NYC listing (often 30–45 days). ` +
            (flags.length ? 'That may line up with the issues below.' : unchecked.length || !matched ? 'Some records could not be checked.' : "We didn't find violations or complaints that obviously explain it — could be price, unit condition, or just timing.")
          : `Listed for ${esc(daysOnMarket)} days — within a fairly normal range.`
      }</p>`);
  }
  if(!flags.length && (unchecked.length || !matched)){
    parts.push(`<p class="empty">${matched ? 'Nothing found in the records that did load.' : 'No city records matched this address, so nothing could be checked.'}</p>`);
    return parts.join('');
  }
  if(!flags.length){
    parts.push('<p class="empty">✅ No major red flags (open violations, recent bedbugs, open DOB complaints, or evictions) found in public records for this address.</p>');
    return parts.join('');
  }
  parts.push('<ul style="margin:0; padding-left:22px;">' + flags.map(f => `
      <li style="margin-bottom:10px;">
        ${f.icon} ${f.text}
        <a href="#${f.anchor}">Jump to details ↓</a> ·
        <a href="${f.source}" target="_blank" rel="noopener">View source on NYC Open Data ↗</a>
      </li>`).join('') + '</ul>');
  return parts.join('');
}
