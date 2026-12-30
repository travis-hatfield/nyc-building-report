// Commute time: estimated door-to-door transit minutes from a building to the saved
// commute anchor (Renter Tools). Shown on the report chip and in the Watchlist.
// Loaded as a plain script by index.html after enrich.js; the order matters (see README.md).
"use strict";

// No free, keyless transit router covers NYC from the browser, so this is a model:
// walk to a nearby station, wait, ride, maybe transfer, walk to the destination.
// It is checked against walking the whole way and the faster one wins. The UI calls
// it an estimate and links to Google Maps for the real trip.
const COMMUTE_MODEL = {
  walkMph: 3,          // same relaxed pace walkTimeMinutes() uses
  walkDetour: 1.15,    // sidewalks never run in a straight line
  rideMph: 17,         // NYC subway average speed, stops included
  rideDetour: 1.15,
  waitMin: 4,          // average platform wait, daytime
  transferMin: 7,      // walk between platforms plus a second wait
  stationRadiusMi: 1,  // how far we'll walk to a station
  stationsPerEnd: 4
};

const SUBWAY_LINE_COLORS = {
  '1':'#ee352e','2':'#ee352e','3':'#ee352e',
  '4':'#00933c','5':'#00933c','6':'#00933c',
  '7':'#b933ad',
  'A':'#0039a6','C':'#0039a6','E':'#0039a6',
  'B':'#ff6319','D':'#ff6319','F':'#ff6319','M':'#ff6319',
  'G':'#6cbe45','J':'#996633','Z':'#996633','L':'#a7a9ac',
  'N':'#fccc0a','Q':'#fccc0a','R':'#fccc0a','W':'#fccc0a',
  'S':'#808183','SIR':'#0039a6'
};
function subwayBullet(route){
  const c = SUBWAY_LINE_COLORS[route] || '#808183';
  const dark = ['N','Q','R','W'].includes(route);
  return `<span class="sub-bullet" style="background:${c};color:${dark ? '#000' : '#fff'}">${esc(route)}</span>`;
}

// MTA Subway Stations (data.ny.gov): small and essentially static, so it is downloaded
// once a session and shared with fetchNearestSubwayStations() in enrich.js.
let subwayStationsPromise = null;
async function loadSubwayStations(){
  if(!subwayStationsPromise){
    const url = `https://data.ny.gov/resource/39hk-dx4f.json?$select=stop_name,daytime_routes,gtfs_latitude,gtfs_longitude,complex_id&$limit=600`;
    subwayStationsPromise = fetch(url, {headers:{'Accept':'application/json'}})
      .then(r => { if(!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); });
    subwayStationsPromise.catch(() => { subwayStationsPromise = null; }); // let a later call retry
  }
  const rows = await subwayStationsPromise;
  return rows.filter(s => s.gtfs_latitude && s.gtfs_longitude).map(s => ({
    name: s.stop_name, complexId: s.complex_id,
    lat: Number(s.gtfs_latitude), lon: Number(s.gtfs_longitude),
    routes: (s.daytime_routes || '').trim().split(/\s+/).filter(Boolean)
  }));
}

function _walkMin(miles){ return miles * COMMUTE_MODEL.walkDetour / COMMUTE_MODEL.walkMph * 60; }
function _nearStations(stations, pt){
  return stations
    .map(s => ({...s, miles: haversineMiles(pt.lat, pt.lon, s.lat, s.lon)}))
    .filter(s => s.miles <= COMMUTE_MODEL.stationRadiusMi)
    .sort((a, b) => a.miles - b.miles)
    .slice(0, COMMUTE_MODEL.stationsPerEnd);
}

// Pure: {lat,lon} x2 + station list -> {minutes, mode, miles, from, to, routes, transfer}.
function estimateCommute(origin, dest, stations){
  const M = COMMUTE_MODEL;
  const miles = haversineMiles(origin.lat, origin.lon, dest.lat, dest.lon);
  let best = {minutes: _walkMin(miles), mode: 'walk', miles};
  const starts = _nearStations(stations, origin), ends = _nearStations(stations, dest);
  for(const a of starts){
    for(const b of ends){
      if(a.lat === b.lat && a.lon === b.lon) continue;
      const shared = a.routes.filter(r => b.routes.includes(r));
      const ride = haversineMiles(a.lat, a.lon, b.lat, b.lon) * M.rideDetour / M.rideMph * 60;
      const minutes = _walkMin(a.miles) + M.waitMin + ride + (shared.length ? 0 : M.transferMin) + _walkMin(b.miles);
      if(minutes < best.minutes){
        best = {minutes, mode: 'transit', miles, from: a.name, to: b.name,
          routes: shared.length ? shared : [a.routes[0], b.routes[0]].filter(Boolean),
          transfer: !shared.length};
      }
    }
  }
  return {...best, minutes: Math.max(1, Math.round(best.minutes))};
}

async function commuteEstimateFor(coords){
  const anchor = loadCommuteAnchor();
  if(!anchor || !coords) return null;
  const stations = await loadSubwayStations().catch(() => []);
  return estimateCommute(coords, anchor, stations);
}

function commuteAnchorLabel(anchor){
  return anchor.displayName ? anchor.displayName.split(',')[0] : anchor.address;
}

function commuteDirectionsUrl(coords, anchor){
  return `https://www.google.com/maps/dir/?api=1` +
    `&origin=${coords.lat},${coords.lon}&destination=${anchor.lat},${anchor.lon}&travelmode=transit`;
}

// Short text plus bullets for a commute estimate, used by the chip and the Watchlist.
function commuteSummaryHtml(est){
  if(!est) return '';
  if(est.mode === 'walk') return `<b>~${est.minutes} min</b> walk`;
  const bullets = est.routes.map(subwayBullet).join(est.transfer ? '<span class="sub-arrow">›</span>' : '');
  return `<b>~${est.minutes} min</b> ${bullets}`;
}
