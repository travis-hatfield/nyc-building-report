// On This Block: a map on each building report with the 311 calls around it, one
// colored dot per address, sized by how many calls it got in the last 12 months.
// Reuses the Leaflet loader from What's Nearby (nearby.js).
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

const BLOCK_MAP_RADIUS_MI = 0.15;
const BLOCK_MAP_LIMIT = 2000;
const BLOCK_CATS = [
  {key:'noise',  label:'Noise',            color:'#b933ad', re:/noise/i},
  {key:'heat',   label:'Heat & water',     color:'#ee352e', re:/heat|hot water|plumbing|water leak|water system/i},
  {key:'pests',  label:'Rodents & pests',  color:'#ff6319', re:/rodent|pest|mice|rat\b|unsanitary animal|bed bug/i},
  {key:'trash',  label:'Trash & sanitation', color:'#00933c', re:/sanitation|dirty|litter|garbage|missed collection|dumping|unsanitary|graffiti/i},
  {key:'street', label:'Street & parking', color:'#c99a00', re:/parking|vehicle|street|traffic|sidewalk|driveway|curb|pothole/i},
  {key:'other',  label:'Everything else',  color:'#0039a6', re:/.*/}
];
function blockCategory(type){ return BLOCK_CATS.find(c => c.re.test(type || '')).key; }

async function fetchBlock311(coords){
  const latD = BLOCK_MAP_RADIUS_MI / 69;
  const lonD = BLOCK_MAP_RADIUS_MI / (69 * Math.cos(coords.lat * Math.PI / 180));
  const since = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const {rows} = await socrataGet('erm2-nwe9', new URLSearchParams({
    '$select': 'latitude,longitude,complaint_type,incident_address',
    '$where': `latitude between ${coords.lat - latD} and ${coords.lat + latD} ` +
              `AND longitude between ${coords.lon - lonD} and ${coords.lon + lonD} ` +
              `AND created_date > '${since}T00:00:00'`,
    '$limit': String(BLOCK_MAP_LIMIT)
  }));
  return rows;
}

// Open HPD violations around the building, one row per building.
async function fetchBlockViolations(coords){
  const latD = BLOCK_MAP_RADIUS_MI / 69;
  const lonD = BLOCK_MAP_RADIUS_MI / (69 * Math.cos(coords.lat * Math.PI / 180));
  const {rows} = await socrataGet('wvxf-dwi5', new URLSearchParams({
    '$select': 'latitude,longitude,housenumber,streetname,count(*) as n',
    '$where': `latitude between ${coords.lat - latD} and ${coords.lat + latD} ` +
              `AND longitude between ${coords.lon - lonD} and ${coords.lon + lonD} ` +
              `AND violationstatus='Open'`,
    '$group': 'latitude,longitude,housenumber,streetname',
    '$limit': '500'
  }));
  return rows.map(r => ({lat: Number(r.latitude), lon: Number(r.longitude),
    address: `${r.housenumber || ''} ${r.streetname || ''}`.trim(), n: Number(r.n) || 0}))
    .filter(b => b.lat && b.lon && b.n);
}

// Rows -> one spot per address: {lat, lon, address, total, byCat, top}.
function groupBlockCalls(rows){
  const spots = new Map();
  for(const r of rows){
    const lat = Number(r.latitude), lon = Number(r.longitude);
    if(!lat || !lon) continue;
    const id = r.incident_address || `${lat.toFixed(5)},${lon.toFixed(5)}`;
    let s = spots.get(id);
    if(!s){ s = {lat, lon, address: r.incident_address || 'Street location', total: 0, byCat: {}, types: {}}; spots.set(id, s); }
    const cat = blockCategory(r.complaint_type);
    s.total++;
    s.byCat[cat] = (s.byCat[cat] || 0) + 1;
    s.types[r.complaint_type] = (s.types[r.complaint_type] || 0) + 1;
  }
  return [...spots.values()].map(s => ({
    ...s, top: Object.entries(s.byCat).sort((a, b) => b[1] - a[1])[0][0]
  })).sort((a, b) => b.total - a.total);
}

function blockMapShell(){
  return `<div class="bm-wrap"><div id="blockMap" class="bm-map" role="img" aria-label="Map of 311 calls near this building"></div><div class="bm-side" id="blockMapSide">${loadingBlock('311 calls on this block')}</div></div>`;
}

let blockMapInstance = null;
async function renderBlockMap(coords){
  const body = document.querySelector('#sec-blockmap .body');
  if(!body) return;
  if(!coords){ body.innerHTML = '<p class="empty">No coordinates came back for this address, so the block map is unavailable.</p>'; return; }
  body.innerHTML = blockMapShell();
  const side = document.getElementById('blockMapSide');
  let rows;
  const [callsRes, violRes] = await Promise.allSettled([fetchBlock311(coords), fetchBlockViolations(coords)]);
  if(callsRes.status === 'rejected'){ side.innerHTML = errBlock(callsRes.reason?.message || '311 lookup failed'); return; }
  rows = callsRes.value;
  const buildings = violRes.status === 'fulfilled' ? violRes.value : [];
  if(!side.isConnected) return; // a newer report replaced this one
  const spots = groupBlockCalls(rows);
  const counts = {};
  spots.forEach(s => Object.entries(s.byCat).forEach(([k, n]) => { counts[k] = (counts[k] || 0) + n; }));
  const hidden = new Set();
  side.innerHTML = renderBlockSide(spots, counts, rows.length, buildings);
  side.addEventListener('click', e => {
    const hot = e.target.closest('.bm-hot-btn');
    if(hot){
      const m = spotMarkers.get(hot.dataset.spot);
      if(m && blockMapInstance){
        blockMapInstance.setView(m.getLatLng(), Math.max(blockMapInstance.getZoom(), 18));
        m.openPopup();
        document.getElementById('blockMap')?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
      }
      return;
    }
    const btn = e.target.closest('.bm-cat');
    if(!btn) return;
    const k = btn.dataset.cat;
    hidden.has(k) ? hidden.delete(k) : hidden.add(k);
    btn.classList.toggle('off', hidden.has(k));
    btn.setAttribute('aria-pressed', String(!hidden.has(k)));
    drawDots();
  });

  let L, layer;
  const spotMarkers = new Map(); // spot index -> circle marker, for the hotspot list
  try{ L = await loadLeaflet(); }
  catch(_){ document.getElementById('blockMap').innerHTML = '<p class="empty">The map could not load. The list beside it still has every hotspot.</p>'; return; }
  const el = document.getElementById('blockMap');
  if(!el || !el.isConnected) return;
  if(blockMapInstance){ blockMapInstance.remove(); blockMapInstance = null; }
  blockMapInstance = L.map(el, {scrollWheelZoom: false}).setView([coords.lat, coords.lon], 17);
  L.tileLayer('https://{s}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}{r}.png', {
    maxZoom: 19, subdomains: 'abcd',
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a> contributors &copy; <a href="https://carto.com/attributions" target="_blank" rel="noopener">CARTO</a>'
  }).addTo(blockMapInstance);
  const ring = L.circle([coords.lat, coords.lon], {radius: BLOCK_MAP_RADIUS_MI * 1609, color: '#000', weight: 1, dashArray: '4 4', fill: false}).addTo(blockMapInstance);
  blockMapInstance.fitBounds(ring.getBounds(), {padding: [8, 8]});
  L.marker([coords.lat, coords.lon], {
    icon: L.divIcon({className: 'bm-home', html: '<span>★</span>', iconSize: [26, 26], iconAnchor: [13, 13]}),
    zIndexOffset: 1000, title: 'This building'
  }).addTo(blockMapInstance).bindPopup('<b>This building</b>');
  const maxTotal = Math.max(1, ...spots.map(s => s.total));
  function drawDots(){
    if(!blockMapInstance) return;
    if(layer) layer.remove();
    layer = L.layerGroup();
    spotMarkers.clear();
    spots.forEach((s, si) => {
      const shown = Object.entries(s.byCat).filter(([k]) => !hidden.has(k));
      const n = shown.reduce((t, [, v]) => t + v, 0);
      if(!n) return;
      const top = shown.sort((a, b) => b[1] - a[1])[0][0];
      const color = BLOCK_CATS.find(c => c.key === top).color;
      const types = Object.entries(s.types).sort((a, b) => b[1] - a[1]).slice(0, 5)
        .map(([t, v]) => `<li>${esc(t)}: <b>${v}</b></li>`).join('');
      const marker = L.circleMarker([s.lat, s.lon], {
        radius: 4 + 14 * Math.sqrt(n / maxTotal), color: '#fff', weight: 1.5,
        fillColor: color, fillOpacity: 0.85
      }).bindPopup(`<b>${esc(s.address)}</b><br>${n} call${n === 1 ? '' : 's'} in 12 months<ul class="bm-pop">${types}</ul>`).addTo(layer);
      spotMarkers.set(String(si), marker);
    });
    if(!hidden.has('hpd')){
      const maxN = Math.max(1, ...buildings.map(b => b.n));
      buildings.forEach(b => {
        const size = Math.round(16 + 12 * Math.sqrt(b.n / maxN));
        L.marker([b.lat, b.lon], {
          title: `${b.address}: ${b.n} open HPD violations`,
          icon: L.divIcon({className: 'bm-viol', iconSize: [size, size], iconAnchor: [size / 2, size / 2],
            html: `<span style="width:${size}px;height:${size}px">${b.n}</span>`})
        }).bindPopup(`<b>${esc(b.address)}</b><br>${b.n} open HPD violation${b.n === 1 ? '' : 's'}`).addTo(layer);
      });
    }
    layer.addTo(blockMapInstance);
  }
  drawDots();
}

function renderBlockSide(spots, counts, total, buildings){
  buildings = buildings || [];
  const violTotal = buildings.reduce((t, b) => t + b.n, 0);
  const hpd = buildings.length ? `
    <h3 class="bm-h">Open HPD violations</h3>
    <button type="button" class="bm-cat bm-cat-hpd" data-cat="hpd" aria-pressed="true" title="Show or hide buildings with open violations">
      <i class="bm-sq"></i><span class="bm-cat-l">${buildings.length} building${buildings.length === 1 ? '' : 's'}</span><span></span><b>${violTotal.toLocaleString('en-US')}</b>
    </button>` : '';
  if(!total) return `<p class="empty">No 311 calls within ${BLOCK_MAP_RADIUS_MI} mi in the last 12 months.</p>${hpd}`;
  const max = Math.max(1, ...Object.values(counts));
  const legend = BLOCK_CATS.filter(c => counts[c.key]).map(c => `
      <button type="button" class="bm-cat" data-cat="${c.key}" aria-pressed="true" title="Show or hide ${esc(c.label)}">
        <i style="background:${c.color}"></i><span class="bm-cat-l">${esc(c.label)}</span>
        <span class="bm-cat-bar"><span style="width:${(counts[c.key] / max * 100).toFixed(1)}%;background:${c.color}"></span></span>
        <b>${counts[c.key]}</b>
      </button>`).join('');
  const hot = spots.slice(0, 5).map((s, si) => {
    const c = BLOCK_CATS.find(x => x.key === s.top);
    return `<li><button type="button" class="bm-hot-btn" data-spot="${si}" title="Show on the map"><i style="background:${c.color}"></i><span>${esc(s.address)}</span><b>${s.total}</b></button></li>`;
  }).join('');
  const capped = total >= BLOCK_MAP_LIMIT ? ` Showing the first ${BLOCK_MAP_LIMIT.toLocaleString('en-US')}.` : '';
  return `
    <p class="bm-total"><b>${total.toLocaleString('en-US')}</b> 311 calls within ${BLOCK_MAP_RADIUS_MI} mi, last 12 months.${capped}</p>
    <div class="bm-cats">${legend}</div>
    ${hpd}
    <h3 class="bm-h">311 hotspots</h3>
    <ol class="bm-hot">${hot}</ol>
    <p class="hint" style="margin:8px 0 0;">Tap a category to hide it, or a hotspot to find it. Bigger dots got more calls; black squares show each building's open HPD violations. Sources: <a href="https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2010-to-Present/erm2-nwe9" target="_blank" rel="noopener">NYC 311 ↗</a>, <a href="https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5" target="_blank" rel="noopener">HPD violations ↗</a></p>`;
}
