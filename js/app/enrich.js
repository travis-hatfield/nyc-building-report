// Extra report sections from other public APIs: transit, safety, tax exemptions, flood zone, Who Owns What, daylight.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Transit & Safety: two more public APIs, layered onto the same address ----------
// Neither dataset knows a "building" — both are geographic. We reuse whatever lat/long
// came back on the datasets already fetched for this address (violations/complaints/
// bedbugs/311 all carry coordinates), so this costs zero extra address-matching risk.
function getBuildingCoords(byKey){
  const sources = ['violations','hpdComplaints','threeOneOne','bedbugs'];
  for(const key of sources){
    const rows = (byKey[key] && byKey[key].rows) || [];
    const hit = rows.find(r => r.latitude && r.longitude && !isNaN(Number(r.latitude)) && !isNaN(Number(r.longitude)));
    if(hit) return {lat: Number(hit.latitude), lon: Number(hit.longitude)};
  }
  return null;
}
function haversineMiles(lat1, lon1, lat2, lon2){
  const R = 3958.8, toRad = d => d * Math.PI / 180;
  const dLat = toRad(lat2-lat1), dLon = toRad(lon2-lon1);
  const a = Math.sin(dLat/2)**2 + Math.cos(toRad(lat1))*Math.cos(toRad(lat2))*Math.sin(dLon/2)**2;
  return R * 2 * Math.asin(Math.sqrt(a));
}
// Straight-line distance -> rough walk time at ~3 mph (a relaxed city walking
// pace, not a racewalk) with a flat 15% detour penalty since real sidewalks
// never run point-to-point the way a haversine distance does.
function walkTimeMinutes(miles){
  const minutes = (miles / 3) * 60 * 1.15;
  return Math.max(1, Math.round(minutes));
}
function walkTimeLabel(miles){
  const m = walkTimeMinutes(miles);
  return `${miles.toFixed(2)} mi · ~${m} min walk`;
}

// MTA Subway Stations (data.ny.gov, same Socrata platform as NYC Open Data) — small
// and essentially static, so fetch once and reuse for every address checked this session.
let subwayStationsPromise = null;
async function fetchNearestSubwayStations(coords){
  if(!subwayStationsPromise){
    const url = `https://data.ny.gov/resource/39hk-dx4f.json?$select=stop_name,daytime_routes,gtfs_latitude,gtfs_longitude,complex_id&$limit=600`;
    subwayStationsPromise = fetch(url, {headers:{'Accept':'application/json'}})
      .then(r => { if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
  }
  const stations = await subwayStationsPromise;
  const withDist = stations
    .filter(s => s.gtfs_latitude && s.gtfs_longitude)
    .map(s => ({
      name: s.stop_name, routes: (s.daytime_routes||'').trim().split(/\s+/).filter(Boolean),
      complexId: s.complex_id,
      miles: haversineMiles(coords.lat, coords.lon, Number(s.gtfs_latitude), Number(s.gtfs_longitude))
    }))
    .sort((a,b) => a.miles - b.miles);
  // collapse multiple platforms of the same station complex into one entry (nearest wins)
  const seen = new Set(), nearest = [];
  for(const s of withDist){
    if(seen.has(s.complexId)) continue;
    seen.add(s.complexId);
    nearest.push(s);
    if(nearest.length === 3) break;
  }
  return nearest;
}

async function fetchCrimeSnapshot(coords){
  // ~0.4mi bounding box (not a true circle — SoQL's within_circle needs a geometry
  // column this dataset doesn't expose in a documented way, so a lat/long box is the
  // reliable option). Longitude degrees are narrower than latitude ones this far
  // north, hence the cos(latitude) correction.
  const milesBox = 0.4;
  const latDelta = milesBox / 69;
  const lonDelta = milesBox / (69 * Math.cos(coords.lat * Math.PI/180));
  const since = new Date(); since.setDate(since.getDate() - 180);
  const sinceStr = since.toISOString().slice(0,10);
  const params = new URLSearchParams({
    '$select': 'law_cat_cd, count(*) as n',
    '$where': `latitude between ${coords.lat-latDelta} and ${coords.lat+latDelta} ` +
              `AND longitude between ${coords.lon-lonDelta} and ${coords.lon+lonDelta} ` +
              `AND cmplnt_fr_dt > '${sinceStr}T00:00:00'`,
    '$group': 'law_cat_cd'
  });
  const url = `https://data.cityofnewyork.us/resource/5uac-w243.json?${params.toString()}`;
  const res = await fetch(url, {headers: socrataHeaders()});
  if(!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  const counts = {FELONY:0, MISDEMEANOR:0, VIOLATION:0};
  rows.forEach(r => { if(counts.hasOwnProperty(r.law_cat_cd)) counts[r.law_cat_cd] = Number(r.n); });
  return {counts, url, radiusMiles: milesBox, sinceStr};
}

async function fetchCrashSnapshot(coords){
  const milesBox = 0.3;
  const latDelta = milesBox / 69;
  const lonDelta = milesBox / (69 * Math.cos(coords.lat * Math.PI/180));
  const since = new Date(); since.setDate(since.getDate() - 180);
  const sinceStr = since.toISOString().slice(0,10);
  const params = new URLSearchParams({
    '$select': 'count(*) as n, sum(number_of_persons_injured) as injured, sum(number_of_persons_killed) as killed',
    '$where': `latitude between ${coords.lat-latDelta} and ${coords.lat+latDelta} ` +
              `AND longitude between ${coords.lon-lonDelta} and ${coords.lon+lonDelta} ` +
              `AND crash_date > '${sinceStr}T00:00:00'`
  });
  const url = `https://data.cityofnewyork.us/resource/h9gi-nx95.json?${params.toString()}`;
  const res = await fetch(url, {headers: socrataHeaders()});
  if(!res.ok) throw new Error(`HTTP ${res.status}`);
  const rows = await res.json();
  const row = rows[0] || {};
  return {crashes:Number(row.n)||0, injured:Number(row.injured)||0, killed:Number(row.killed)||0, radiusMiles:milesBox, sinceStr, url};
}

// Bus stops, Citi Bike docks, parks, groceries, and "third places" (coffee +
// bars/nightlife, used as a wellness proxy below) all come from the same
// Overpass proxy that already backs the Explore tab — one query instead of
// five separate ones. 0.5mi keeps this "genuinely walkable from this
// building," not "somewhere in the neighborhood."
async function fetchLivabilityAmenities(coords){
  const pois = await fetchNearbyPOIs(coords.lat, coords.lon, 0.5,
    ['busstop', 'bikeshare', 'parks', 'grocery', 'coffee', 'nightlife']);
  const withDist = pois.map(p => ({...p, miles: haversineMiles(coords.lat, coords.lon, p.lat, p.lon)}));
  const nearest = (cat, n) => withDist.filter(p => p.cat === cat).sort((a,b) => a.miles-b.miles).slice(0, n);
  const countOf = cat => withDist.filter(p => p.cat === cat).length;
  return {
    busStops: nearest('busstop', 3),
    citibike: nearest('bikeshare', 3),
    parksCount: countOf('parks'),
    groceryCount: countOf('grocery'),
    thirdPlacesCount: countOf('coffee') + countOf('nightlife')
  };
}

function renderTransitSafety(coords, subwayResult, crimeResult, crashResult, amenityResult){
  if(!coords){
    return '<p class="empty">No coordinates came back from any dataset for this address, so transit and safety data couldn\'t be looked up.</p>';
  }
  const parts = [];

  if(subwayResult.status === 'fulfilled' && subwayResult.value.length){
    parts.push(`<h3 style="margin:0 0 8px; font-size:1rem;">Nearest subway stations</h3>`);
    parts.push(subwayResult.value.map(s => `
        <div class="building-row" style="cursor:default;">
          <div>
            <div class="addr">${esc(s.name)}</div>
            <div class="meta">${s.routes.map(subwayBullet).join('') || '—'}</div>
          </div>
          <span class="meta">${walkTimeLabel(s.miles)}</span>
        </div>`).join(''));
    parts.push(`<div class="src-links"><a href="https://data.ny.gov/Transportation/MTA-Subway-Stations/39hk-dx4f" target="_blank" rel="noopener">MTA Subway Stations dataset ↗</a></div>`);
  } else if(subwayResult.status === 'rejected'){
    parts.push(errBlock(subwayResult.reason && subwayResult.reason.message || 'subway lookup failed'));
  } else {
    parts.push('<p class="empty">No subway stations found nearby.</p>');
  }

  parts.push('<hr style="border:none; border-top:1px solid var(--border); margin:16px 0;">');

  if(amenityResult && amenityResult.status === 'fulfilled'){
    const {busStops, citibike} = amenityResult.value;
    parts.push(`<h3 style="margin:0 0 8px; font-size:1rem;">Nearest bus stops</h3>`);
    if(busStops.length){
      parts.push(busStops.map(s => `
          <div class="building-row" style="cursor:default;">
            <div><div class="addr">${esc(s.hasName ? s.name : 'Bus stop')}</div></div>
            <span class="meta">${walkTimeLabel(s.miles)}</span>
          </div>`).join(''));
    } else {
      parts.push('<p class="empty">No mapped bus stops within 0.5 mi.</p>');
    }
    parts.push(`<h3 style="margin:16px 0 8px; font-size:1rem;">Nearest Citi Bike stations</h3>`);
    if(citibike.length){
      parts.push(citibike.map(s => `
          <div class="building-row" style="cursor:default;">
            <div><div class="addr">${esc(s.hasName ? s.name : 'Bike share dock')}</div></div>
            <span class="meta">${walkTimeLabel(s.miles)}</span>
          </div>`).join(''));
    } else {
      parts.push('<p class="empty">No bike-share docks within 0.5 mi.</p>');
    }
    parts.push(`<p class="hint">Bus stops and bike-share docks come from OpenStreetMap, community-mapped rather than an official MTA/Lyft feed — usually complete in NYC but occasionally missing a brand-new dock or stop.</p>`);
  } else if(amenityResult && amenityResult.status === 'rejected'){
    parts.push(errBlock(amenityResult.reason && amenityResult.reason.message || 'bus/bike-share lookup failed'));
  }

  parts.push('<hr style="border:none; border-top:1px solid var(--border); margin:16px 0;">');

  if(crimeResult.status === 'fulfilled'){
    const {counts, url, radiusMiles, sinceStr} = crimeResult.value;
    const total = counts.FELONY + counts.MISDEMEANOR + counts.VIOLATION;
    parts.push(`<h3 style="margin:0 0 8px; font-size:1rem;">NYPD complaints within ~${radiusMiles} mi (since ${fmtDate(sinceStr)})</h3>`);
    parts.push(`<div class="summary-grid">
        ${statCard(total, 'Total complaints')}
        ${statCard(counts.FELONY, 'Felony', counts.FELONY>0?'bad':'good')}
        ${statCard(counts.MISDEMEANOR, 'Misdemeanor', counts.MISDEMEANOR>0?'warn':'good')}
        ${statCard(counts.VIOLATION, 'Violation')}
      </div>`);
    parts.push(`<p class="hint">Area-level context, not specific to this building — NYPD complaints logged within roughly ${radiusMiles} miles, straight-line. A dense commercial strip nearby will show more activity than a quiet residential block even if both are equally safe.</p>`);
    parts.push(`<div class="src-links">
        <a href="https://data.cityofnewyork.us/Public-Safety/NYPD-Complaint-Data-Current-Year-To-Date-/5uac-w243" target="_blank" rel="noopener">NYPD Complaint Data dataset ↗</a>
        <a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a>
      </div>`);
  } else {
    parts.push(errBlock(crimeResult.reason && crimeResult.reason.message || 'crime lookup failed'));
  }

  parts.push('<hr style="border:none; border-top:1px solid var(--border); margin:16px 0;">');

  if(crashResult.status === 'fulfilled'){
    const {crashes, injured, killed, radiusMiles, sinceStr, url} = crashResult.value;
    parts.push(`<h3 style="margin:0 0 8px; font-size:1rem;">Traffic crashes within ~${radiusMiles} mi (since ${fmtDate(sinceStr)})</h3>`);
    parts.push(`<div class="summary-grid">
        ${statCard(crashes, 'Crashes', crashes>0?'warn':'good')}
        ${statCard(injured, 'People injured', injured>0?'bad':'good')}
        ${statCard(killed, 'People killed', killed>0?'bad':'good')}
      </div>`);
    parts.push(`<div class="src-links">
        <a href="https://data.cityofnewyork.us/Public-Safety/Motor-Vehicle-Collisions-Crashes/h9gi-nx95" target="_blank" rel="noopener">Motor Vehicle Collisions dataset ↗</a>
        <a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a>
      </div>`);
  } else {
    parts.push(errBlock(crashResult.reason && crashResult.reason.message || 'crash lookup failed'));
  }

  return parts.join('');
}

// ---------- Tax Exemptions & Rent Stabilization signal ----------
// 421-a and J-51 are the two tax-exemption programs that generally require a building's
// affected units to stay rent-stabilized for the benefit period. DOF's own exemption
// codes (e.g. "5110") aren't self-explanatory, so we decode them against DOF's own
// Exemption Classification Codes reference table rather than guessing at code numbers.
function getBuildingBbl(byKey){
  const sources = ['violations','hpdComplaints','threeOneOne','dobComplaints','bedbugs','permits'];
  for(const key of sources){
    const rows = (byKey[key] && byKey[key].rows) || [];
    const hit = rows.find(r => r.bbl && /^\d{10}$/.test(String(r.bbl)));
    if(hit) return String(hit.bbl);
  }
  return null;
}

// ---------- Building facts: size and age from the city's tax lot data (PLUTO) ----------
// PLUTO describes a lot, which can hold several buildings (a housing complex), so units
// are averaged over them. Returns null when the lot isn't found.
async function fetchPropertyFacts(bbl){
  const params = new URLSearchParams({
    '$select': 'unitsres,yearbuilt,numfloors,numbldgs', '$where': `bbl=${Number(bbl)}`, '$limit': '1'
  });
  const {rows} = await socrataGet('64uk-42ks', params);
  return rows.length ? propertyFacts(rows[0]) : null;
}
function propertyFacts(row){
  const n = k => Number(row[k]) || 0;
  return {
    units: Math.round(n('unitsres') / Math.max(1, n('numbldgs'))) || null,
    yearBuilt: n('yearbuilt') || null, // PLUTO uses 0 for unknown
    floors: Math.round(n('numfloors')) || null
  };
}
function propertyFactsText(p){
  if(!p) return '';
  return [
    p.yearBuilt && `Built ${p.yearBuilt}`,
    p.units && `${p.units.toLocaleString()} apartment${p.units === 1 ? '' : 's'}`,
    p.floors && `${p.floors} floor${p.floors === 1 ? '' : 's'}`
  ].filter(Boolean).join(' · ');
}

let exemptionCodeMapPromise = null;
function getExemptionCodeMap(){
  if(!exemptionCodeMapPromise){
    exemptionCodeMapPromise = socrataGet('myn9-hwsy', new URLSearchParams({'$limit':'5000'}))
      .then(({rows}) => {
        const map = {};
        rows.forEach(r => { if(!map[r.exempt_code]) map[r.exempt_code] = {description:r.description, legalRef:r.legal_ref||''}; });
        return map;
      })
      .catch(() => ({}));
  }
  return exemptionCodeMapPromise;
}

async function fetchTaxExemptions(bbl){
  const params = new URLSearchParams({'$where': `parid='${soql(bbl)}'`, '$limit': '50'});
  const [{rows, url}, codeMap] = await Promise.all([socrataGet('muvi-b6kx', params), getExemptionCodeMap()]);
  const decoded = rows.map(r => {
    const info = codeMap[r.exmp_code] || codeMap[String(r.exmp_code).split('-')[0]] || null;
    const desc = info ? info.description : `Code ${r.exmp_code}`;
    const legalRef = info ? info.legalRef : '';
    return {code:r.exmp_code, desc, flagged: /421A|J51/i.test(desc+' '+legalRef), amount: Number(r.curexmptot)||0};
  });
  return {decoded, url};
}

function renderTaxExemptions(bbl, result){
  if(!bbl){
    return '<p class="empty">No BBL came back from any dataset for this address, so property tax exemption records couldn\'t be looked up.</p>';
  }
  if(result.status !== 'fulfilled'){
    return errBlock(result.reason && result.reason.message || 'exemption lookup failed');
  }
  const {decoded, url} = result.value;
  const dofLink = `<div class="src-links"><a href="https://data.cityofnewyork.us/City-Government/Property-Exemption-Detail/muvi-b6kx" target="_blank" rel="noopener">Property Exemption Detail dataset ↗</a> <a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a></div>`;
  const condoCaveat = `<p class="hint">Condos and co-ops assign a separate BBL to each individual unit — this only looked up the one BBL that happened to surface in this building's other public records, so it may reflect a different unit than yours in a condo/co-op building. Rental buildings generally have one BBL for the whole building, so this is more reliable there.</p>`;
  if(!decoded.length){
    return `<p class="empty">No active property tax exemptions found for this BBL — no 421-a/J-51 signal either way.</p>${condoCaveat}${dofLink}`;
  }
  const flagged = decoded.filter(d => d.flagged);
  let html = flagged.length
    ? `<p class="hint" style="color:var(--warn);">🏷️ This building has a <strong>${flagged.map(f=>esc(f.desc)).join(', ')}</strong> exemption on file. Buildings receiving 421-a or J-51 benefits are generally required to keep affected units rent-stabilized for the benefit period — this doesn't confirm your specific unit is stabilized, but it's worth requesting a <a href="https://hcr.ny.gov/rent-history" target="_blank" rel="noopener">DHCR rent history</a> to check for sure.</p>`
    : `<p class="hint">No 421-a or J-51 exemption found among this building's tax exemption records (other exemption types below may still apply, e.g. senior/veteran/nonprofit).</p>`;
  html += condoCaveat;
  html += `<table><thead><tr><th>Exemption</th><th>Code</th><th>Current benefit</th></tr></thead><tbody>`;
  decoded.forEach(d => {
    html += `<tr><td>${esc(d.desc)}</td><td class="muted">${esc(d.code)}</td><td>$${d.amount.toLocaleString()}</td></tr>`;
  });
  html += `</tbody></table>${dofLink}`;
  return html;
}

// Positive-framed banner shown at the top of the report when the building has an
// active 421-a or J-51 tax exemption. Those programs require the beneficiary
// building to keep its residential units rent-stabilized during the benefit
// period, so the presence of one is a genuine positive signal for a renter (rent
// increases capped by the Rent Guidelines Board instead of the landlord's
// discretion at renewal). Careful with the copy: we can't guarantee a specific
// unit is stabilized (only that the building has stabilized units), and the
// condo/co-op BBL caveat still applies — see renderTaxExemptions above.
function renderRentStabBanner(bbl, result){
  if(!bbl || !result || result.status !== 'fulfilled') return '';
  const decoded = result.value && result.value.decoded;
  if(!Array.isArray(decoded) || !decoded.length) return '';
  const flagged = decoded.filter(d => d.flagged);
  if(!flagged.length) return '';
  const programs = flagged.map(f => f.desc).join(' + ');
  return `<div class="card full rent-stab-banner">
      <div class="rs-title">🏷️ Likely rent-stabilized</div>
      <div class="rs-body">
        This building has an active <strong>${esc(programs)}</strong> tax exemption on file — buildings receiving these benefits are generally required to keep affected units <strong>rent-stabilized</strong> for the benefit period. Rent increases would be capped by the <a href="https://rentguidelinesboard.cityofnewyork.us/current-guidelines/" target="_blank" rel="noopener">Rent Guidelines Board's</a> annual limits (typically 2–5%) instead of whatever the landlord sets at renewal.
      </div>
      <div class="rs-caveat">
        This doesn't confirm <em>your specific unit</em> is stabilized — request a
        <a href="https://hcr.ny.gov/rent-history" target="_blank" rel="noopener">DHCR rent history ↗</a>
        (free, sent by mail in ~2 weeks) to verify. See the "Tax Exemptions" section below for the full record.
      </div>
    </div>`;
}

// ---------- FEMA Flood Zone ----------
// FEMA's own National Flood Hazard Layer map service, queried directly by point —
// free, no key, and authoritative (it's literally what mortgage lenders and flood
// insurance are based on), so no need to hunt for an NYC Open Data mirror of it.
// Layer 28 ("Flood Hazard Zones") is the polygon layer that carries the actual
// zone designation at a given lat/lon.
const FEMA_NFHL_ZONES_LAYER = 'https://hazards.fema.gov/arcgis/rest/services/public/NFHL/MapServer/28/query';

// FLD_ZONE code -> {label, tone, risk}. Reference: FEMA's own zone definitions
// (https://www.fema.gov/glossary/flood-zones). "SFHA" = Special Flood Hazard
// Area, the zone where mortgage lenders require flood insurance.
function describeFloodZone(zone, subty){
  const z = (zone || '').toUpperCase();
  if(z === 'X' || z === 'C'){
    const isModerate = /0\.2 PCT|500.?YEAR|MODERATE/i.test(subty || '');
    return isModerate
      ? {label:`Zone ${z} — moderate flood hazard (0.2% annual chance / "500-year" floodplain)`, tone:'warn', sfha:false}
      : {label:`Zone ${z} — minimal flood hazard`, tone:'good', sfha:false};
  }
  if(/^V/.test(z)){
    return {label:`Zone ${z} — coastal high-hazard area (storm surge & wave action, 1% annual chance)`, tone:'bad', sfha:true};
  }
  if(/^A/.test(z)){
    return {label:`Zone ${z} — high flood hazard (1% annual chance / "100-year" floodplain)`, tone:'bad', sfha:true};
  }
  if(z === 'D'){
    return {label:'Zone D — flood hazard undetermined (area not fully studied by FEMA)', tone:'warn', sfha:false};
  }
  return {label:`Zone ${z || 'Unknown'}`, tone:'', sfha:false};
}

async function fetchFloodZone(coords){
  const params = new URLSearchParams({
    geometry: `${coords.lon},${coords.lat}`,
    geometryType: 'esriGeometryPoint',
    inSR: '4326',
    spatialRel: 'esriSpatialRelIntersects',
    outFields: 'FLD_ZONE,ZONE_SUBTY,SFHA_TF',
    returnGeometry: 'false',
    f: 'json'
  });
  const url = `${FEMA_NFHL_ZONES_LAYER}?${params.toString()}`;
  const res = await fetch(url, {headers:{'Accept':'application/json'}});
  if(!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  if(data.error) throw new Error(data.error.message || 'FEMA service error');
  const feature = (data.features || [])[0];
  return {feature: feature ? feature.attributes : null, url};
}

function renderFloodZone(coords, result){
  if(!coords){
    return '<p class="empty">No coordinates came back from any dataset for this address, so flood zone couldn\'t be looked up.</p>';
  }
  const mscUrl = `https://msc.fema.gov/portal/search?AddressQuery=${encodeURIComponent(`${coords.lat},${coords.lon}`)}`;
  const mscLink = `<div class="src-links"><a href="${mscUrl}" target="_blank" rel="noopener">View the official FEMA flood map for this location ↗</a></div>`;
  if(!result || result.status !== 'fulfilled'){
    return errBlock((result && result.reason && result.reason.message) || 'flood zone lookup failed') + mscLink;
  }
  const {feature, url} = result.value;
  if(!feature){
    return `<p class="empty">This point didn't match a mapped FEMA flood zone — either it's just outside FEMA's mapped area, or the point fell in a data gap. Check the official map to be sure.</p>${mscLink}`;
  }
  const {label, tone, sfha} = describeFloodZone(feature.FLD_ZONE, feature.ZONE_SUBTY);
  const insuranceNote = sfha
    ? `Properties in a Special Flood Hazard Area typically require flood insurance if the building has a federally-backed mortgage — worth budgeting for if you're the one paying utilities/insurance, and worth asking about for a basement or ground-floor unit specifically.`
    : `Outside FEMA's Special Flood Hazard Area — flood insurance usually isn't required by a mortgage lender here, though it's still optional coverage worth considering near water.`;
  return `
      <div class="summary-grid">
        ${statCard(feature.FLD_ZONE || '—', 'FEMA flood zone', tone)}
      </div>
      <p class="hint" style="margin-top:10px;"><strong>${esc(label)}</strong></p>
      <p class="hint">${insuranceNote}</p>
      ${mscLink}
      <div class="src-links"><a href="${url}" target="_blank" rel="noopener">View raw query results (JSON) ↗</a></div>
    `;
}

// ---------- Who Owns What: JustFix portfolio lookup ----------
// JustFix's Who Owns What ties an address to every OTHER building the same
// ownership network is behind — so a "small landlord" with 40 buildings and
// 2,000 units gets caught for what they are. We already link to their site
// in the external-sources block; this pulls the summary INTO the report so
// it's part of what the reader sees at a glance instead of one click away.
//
// API is free, no key, CORS-open. Two endpoints used here:
//   /api/address           - looks up a single building's registration
//   /api/address/aggregate - returns portfolio-wide stats when given a bbl
const WOW_BASE = 'https://api.justfix.org/api';
async function fetchWowPortfolio(bbl){
  if(!bbl) return null;
  const url = `${WOW_BASE}/address/aggregate?bbl=${encodeURIComponent(bbl)}`;
  const res = await fetch(url, {headers: {'Accept': 'application/json'}});
  if(!res.ok) throw new Error(`Who Owns What ${res.status}`);
  const data = await res.json();
  const row = (data && data.result && data.result[0]) || null;
  return {row, url};
}
function renderWowPortfolio(bbl, result, wowLink){
  if(!bbl) return '';
  if(!result || result.status !== 'fulfilled'){
    return `<p class="empty">Couldn't reach Who Owns What. <a href="${wowLink}" target="_blank" rel="noopener">Open it directly ↗</a></p>`;
  }
  const {row, url} = result.value || {};
  if(!row || !Number(row.bldgs)){
    // "bldgs: 0" means JustFix knows about the address but has no linked
    // portfolio for it (typical for a lot without an HPD registration, e.g.
    // owner-occupied 1-3 family homes). Show the link out, not an error.
    return `<p class="empty">No linked portfolio was found for this address on JustFix — usually means the building isn't in HPD's registration database (small owner-occupied buildings often aren't). <a href="${wowLink}" target="_blank" rel="noopener">Search JustFix directly ↗</a></p>`;
  }

  // JustFix aggregate schema (verified live 2026-09):
  //   bldgs, units, age (years since built),
  //   totalopenviolations, totalviolations, openviolationsperbldg, openviolationsperresunit,
  //   totalevictions, avgevictions,
  //   totalrsgain, totalrsloss, totalrsdiff, rsproportion,
  //   topowners (array of {value, count} — recurring owner names),
  //   topcorp, topbusinessaddr (single strings)
  const bldgs     = Number(row.bldgs) || 0;
  const units     = Number(row.units) || null;
  const evictions = row.totalevictions != null ? Number(row.totalevictions) : null;
  const openviol  = row.totalopenviolations != null ? Number(row.totalopenviolations) : null;
  const perUnit   = row.openviolationsperresunit != null ? Number(row.openviolationsperresunit) : null;
  const rsdiff    = row.totalrsdiff != null ? Number(row.totalrsdiff) : null;

  const owners = Array.isArray(row.topowners) ? row.topowners.slice(0, 4) : [];

  const tile = (num, lbl, tone) => num == null ? '' :
    `<div class="wow-stat${tone?' '+tone:''}"><div class="num">${Number(num).toLocaleString()}</div><div class="lbl">${lbl}</div></div>`;

  const portfolioIsLarge = bldgs >= 10;

  return `
      <div class="wow-portfolio">
        <p class="hint" style="margin-top:0;">The ownership network behind this address controls <strong>${bldgs.toLocaleString()} building${bldgs===1?'':'s'}</strong>${units?` and about <strong>${units.toLocaleString()} residential units</strong>`:''} citywide. ${portfolioIsLarge ? 'A portfolio this size means what happens in <em>other</em> buildings on it is a meaningful signal about how this one is likely to be managed.' : ''}</p>
        <div class="wow-summary">
          ${tile(bldgs, 'Buildings')}
          ${tile(units, 'Units')}
          ${tile(openviol, 'Open violations', openviol && openviol > 50 ? 'warn' : '')}
          ${perUnit != null ? `<div class="wow-stat${perUnit > 1 ? ' warn' : ''}"><div class="num">${perUnit.toFixed(2)}</div><div class="lbl">Open viol. / unit</div></div>` : ''}
          ${tile(evictions, 'Evictions filed', evictions && evictions > 5 ? 'warn' : '')}
        </div>
        ${rsdiff != null && rsdiff < 0 ? `<p class="hint" style="color:#c93500;"><strong>Warning:</strong> This portfolio has <strong>${Math.abs(rsdiff).toLocaleString()} fewer rent-stabilized units</strong> than it did in 2007. Some conversion is legal, but a large drop is a common signal of aggressive deregulation practices.</p>` : ''}
        ${owners.length ? `<div class="wow-owner-list"><strong>Owners on record:</strong> ${owners.map(o => `<span class="wow-owner">${esc(o.value || o)}${o.count ? ` <small>(${o.count})</small>` : ''}</span>`).join('')}</div>` : ''}
        <div class="src-links" style="margin-top:12px;">
          <a href="${wowLink}" target="_blank" rel="noopener">Full portfolio on Who Owns What ↗</a>
          ${url ? `<a href="${url}" target="_blank" rel="noopener">Raw API response ↗</a>` : ''}
        </div>
      </div>
    `;
}

// ---------- Sun / Daylight profile for the building's coordinates ----------
// Uses SunCalc (loaded from cdnjs on demand) to compute sunrise/sunset for
// today and the two solstices. Renters ask "how much light does this get?"
// and the honest answer without knowing the specific unit's orientation is
// the daylight envelope for the LOCATION — plus a note on which direction
// gets which time of day so the reader can match it to a unit's windows.
let sunCalcLoadingPromise = null;
function loadSunCalc(){
  if(window.SunCalc) return Promise.resolve(window.SunCalc);
  if(sunCalcLoadingPromise) return sunCalcLoadingPromise;
  sunCalcLoadingPromise = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/suncalc/1.9.0/suncalc.min.js';
    s.onload = () => resolve(window.SunCalc);
    s.onerror = () => reject(new Error('Failed to load SunCalc'));
    document.head.appendChild(s);
  });
  return sunCalcLoadingPromise;
}
function fmtTime(d){
  if(!d || isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-US', {hour:'numeric', minute:'2-digit', timeZone:'America/New_York'});
}
function fmtHours(ms){
  const h = ms / 3600000;
  const hh = Math.floor(h), mm = Math.round((h - hh) * 60);
  return `${hh}h ${mm.toString().padStart(2,'0')}m`;
}
async function fetchSunProfile(coords){
  const SunCalc = await loadSunCalc();
  const now = new Date();
  const y = now.getFullYear();
  // Solstices are always ~Dec 21 (winter) and ~Jun 21 (summer) — good enough
  // for the "shortest day / longest day" bracketing without astronomical exactness.
  const winter = new Date(y, 11, 21, 12);
  const summer = new Date(y, 5, 21, 12);
  return {
    today:  SunCalc.getTimes(now,    coords.lat, coords.lon),
    winter: SunCalc.getTimes(winter, coords.lat, coords.lon),
    summer: SunCalc.getTimes(summer, coords.lat, coords.lon)
  };
}
function renderSunProfile(coords, result){
  if(!coords) return '<p class="empty">No coordinates for this building, so daylight couldn\'t be computed.</p>';
  if(!result || result.status !== 'fulfilled') return errBlock((result && result.reason && result.reason.message) || 'Sun/daylight lookup failed');
  const {today, winter, summer} = result.value;
  const tile = (title, times) => `
      <div class="sun-tile">
        <h4>${esc(title)}</h4>
        <div class="sr"><span class="lbl">🌅 Sunrise</span><span class="val">${fmtTime(times.sunrise)}</span></div>
        <div class="ss"><span class="lbl">🌇 Sunset</span><span class="val">${fmtTime(times.sunset)}</span></div>
        <div class="sr" style="margin-top:6px; padding-top:6px; border-top:1px solid #f0e6c9;"><span class="lbl">Daylight</span><span class="val">${fmtHours(times.sunset - times.sunrise)}</span></div>
      </div>`;
  return `
      <div class="sun-card">
        <div class="sun-summary">
          ${tile('Today', today)}
          ${tile('Winter solstice (shortest day)', winter)}
          ${tile('Summer solstice (longest day)', summer)}
        </div>
        <p class="sun-guidance">
          A window's exposure matters more than the building's location: <strong>South-facing</strong> windows get the most direct sun year-round; <strong>East</strong> catches morning light, <strong>West</strong> catches strong afternoon light (hot in summer), and <strong>North</strong> gets steady but indirect light. Ask the listing agent which way the specific unit faces — it changes the light hours by hours per day.
        </p>
      </div>`;
}
