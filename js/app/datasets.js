// DATASETS: the NYC Open Data sources behind a building report, and how each one is queried and rendered.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Dataset configuration (NYC Open Data / Socrata) ----------
const DATASETS = [
  {
    key:'violations', label:'HPD Housing Code Violations', agency:'HPD', icon:'⚠️',
    id:'wvxf-dwi5',
    landing:'https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Violations/wvxf-dwi5',
    houseField:'housenumber', streetField:'streetname', boroField:'boro',
    order:'inspectiondate DESC', limit:2000,
    registrationIdField:'registrationid', render: renderViolations
  },
  {
    key:'hpdComplaints', label:'HPD Housing Complaints', agency:'HPD', icon:'🛠️',
    id:'ygpa-z7cr',
    landing:'https://data.cityofnewyork.us/Housing-Development/Housing-Maintenance-Code-Complaints-and-Problems/ygpa-z7cr',
    houseField:'house_number', streetField:'street_name', boroField:'borough',
    exactFirst:true, // the wildcard street search often passes the 14s timeout here
    order:'received_date DESC', limit:300,
    render: renderHpdComplaints
  },
  {
    key:'bedbugs', label:'Bedbug Filings', agency:'HPD', icon:'🐛',
    id:'wz6d-d3jb',
    landing:'https://data.cityofnewyork.us/Housing-Development/Bedbug-Reporting/wz6d-d3jb',
    houseField:'house_number', streetField:'street_name', boroField:'borough',
    order:'filing_date DESC', limit:100,
    registrationIdField:'registration_id', render: renderBedbugs
  },
  {
    key:'dobComplaints', label:'DOB Building Complaints', agency:'DOB', icon:'🏗️',
    id:'eabe-havv',
    landing:'https://data.cityofnewyork.us/Housing-Development/DOB-Complaints-Received/eabe-havv',
    houseField:'house_number', streetField:'house_street', boroField:null,
    // No borough column, so 100 Broadway would mix Manhattan's and Brooklyn's records.
    // The first digit of the BIN (and of the community board) is the borough code.
    keepRow: (r, ctx) => {
      const code = String(r.bin || r.community_board || '').trim()[0];
      return !code || !BORO_CODES[ctx.borough] || code === BORO_CODES[ctx.borough];
    },
    // date_entered is MM/DD/YYYY text here, so the API can't order it by date: fetch
    // more than any one address normally has and sort after the fact.
    sortRows: (a, b) => new Date(b.date_entered) - new Date(a.date_entered),
    order:'complaint_number DESC', limit:1000,
    render: renderDobComplaints
  },
  {
    key:'threeOneOne', label:'311 Service Requests', agency:'311', icon:'📞',
    id:'erm2-nwe9',
    landing:'https://data.cityofnewyork.us/Social-Services/311-Service-Requests-from-2010-to-Present/erm2-nwe9',
    houseField:null, streetField:'incident_address', boroField:'borough', addressIsFull:true, exactAddress:true,
    order:'created_date DESC', limit:200,
    render: renderThreeOneOne
  },
  {
    key:'evictions', label:'Evictions (NYC Marshals)', agency:'DOI', icon:'📦',
    id:'6z8x-wfk4',
    landing:'https://data.cityofnewyork.us/City-Government/Evictions/6z8x-wfk4',
    houseField:null, streetField:'eviction_address', boroField:'borough', addressIsFull:true,
    order:'executed_date DESC', limit:100,
    render: renderEvictions
  },
  {
    key:'registrations', label:'HPD Property Registration', agency:'HPD', icon:'🗂️',
    id:'tesw-yqqr',
    landing:'https://data.cityofnewyork.us/Housing-Development/Multiple-Dwelling-Registrations/tesw-yqqr',
    houseField:'housenumber', streetField:'streetname', boroField:'boro',
    order:'lastregistrationdate DESC', limit:10,
    registrationIdField:'registrationid', render: renderRegistrations
  },
  {
    key:'rodents', label:'Rodent Inspection History', agency:'DOHMH', icon:'🐀',
    id:'p937-wjvj',
    landing:'https://data.cityofnewyork.us/Health/Rodent-Inspection/p937-wjvj',
    houseField:'house_number', streetField:'street_name', boroField:'boro_code',
    boroTransform: b => BORO_CODES[b],
    order:'inspection_date DESC', limit:300,
    render: renderRodents
  },
  {
    key:'litigation', label:'Housing Court Cases', agency:'HPD', icon:'⚖️',
    id:'59kj-x8nc',
    landing:'https://data.cityofnewyork.us/Housing-Development/Housing-Litigations/59kj-x8nc',
    houseField:'housenumber', streetField:'streetname', boroField:'boroid',
    boroTransform: b => BORO_CODES[b],
    order:'caseopendate DESC', limit:300,
    render: renderLitigation
  },
  {
    // DOB moved filings to DOB NOW; the older dataset below leaves those jobs out.
    key:'dobNow', label:'Construction Permits (DOB NOW)', agency:'DOB', icon:'🏗️',
    id:'rbx6-tga4',
    landing:'https://data.cityofnewyork.us/Housing-Development/DOB-NOW-Build-Approved-Permits/rbx6-tga4',
    houseField:'house_no', streetField:'street_name', boroField:'upper(borough)',
    order:'issued_date DESC', limit:300,
    render: renderDobNowPermits
  },
  {
    key:'permits', label:'Older Construction Filings', agency:'DOB', icon:'🏗️',
    id:'ic3t-wcy2',
    landing:'https://data.cityofnewyork.us/Housing-Development/DOB-Job-Application-Filings/ic3t-wcy2',
    houseField:'house__', streetField:'street_name', boroField:'borough',
    order:'latest_action_date DESC', limit:200,
    render: renderPermits
  }
];
const CONTACTS = {
  id:'feu5-w2e2',
  landing:'https://data.cityofnewyork.us/Housing-Development/Registration-Contacts/feu5-w2e2'
};

const BORO_NAMES = {MANHATTAN:'Manhattan', BROOKLYN:'Brooklyn', QUEENS:'Queens', BRONX:'Bronx', 'STATEN ISLAND':'Staten Island'};
// Standard NYC borough codes, used by datasets (like DOHMH rodent inspections) that key on the number instead of the name.
const BORO_CODES = {MANHATTAN:'1', BRONX:'2', BROOKLYN:'3', QUEENS:'4', 'STATEN ISLAND':'5'};

// Top of the NYC Public Advocate's Worst Landlord Watchlist for 2025
// (released Jan 2026, covering 2025 violation data). The Watchlist site
// (landlordwatchlist.com) is client-side rendered with no reliable JSON
// endpoint we can hit from a browser — the data below was pulled from
// multiple press sources reporting the top ranks. UPDATE ANNUALLY when the
// Public Advocate publishes the next list (typically January of the new
// year — search "NYC Public Advocate Worst Landlord Watchlist").
//
// We only carry the top 10 rather than all 100 because:
//  (a) getting the full 100 with structured rank data requires manually
//      parsing the watchlist site (JS-heavy, no export)
//  (b) the top 10 catches the worst offenders — the tail of a "worst 100"
//      list is by definition less severe
//  (c) an outdated match risks false-positives (someone with a common name
//      whose namesake is on last year's list but not this year's)
const WORST_LANDLORDS_YEAR = 2025;
const WORST_LANDLORDS_URL = 'https://www.landlordwatchlist.com/everylandlord';
const WORST_LANDLORDS = [
  {rank:1,  name:'Margaret Brunn',   openViolations:4872, buildings:24, company:'A&E Real Estate Holdings'},
  {rank:2,  name:'Donald Hastings',  openViolations:3889, buildings:36, company:'A&E Real Estate Holdings'},
  {rank:3,  name:'Barry Singer',     openViolations:2885, buildings:15, company:null},
  {rank:4,  name:'Joseph Cafiero',   openViolations:2871, buildings:19, company:null},
  {rank:5,  name:'Peter Fine',       openViolations:2206, buildings:7,  company:null},
  {rank:6,  name:'Robyn Lucas',      openViolations:2101, buildings:14, company:null},
  {rank:7,  name:'Yonatan Bahumi',   openViolations:1801, buildings:34, company:null},
  {rank:8,  name:'Claudette Henry',  openViolations:1738, buildings:25, company:null},
  {rank:9,  name:'Joseph Pistilli',  openViolations:1656, buildings:8,  company:null},
  {rank:10, name:'David Tennenbaum', openViolations:1549, buildings:14, company:null}
];

// Normalize a name for matching: uppercase, letters and spaces only, collapse
// runs of whitespace. Turns "O'Connor, Jr." into "O CONNOR JR" so punctuation
// and case differences don't block a real match.
function normalizeName(s){
  return String(s || '').toUpperCase().replace(/[^A-Z\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Cross-reference HPD registration contacts against the Worst Landlord list.
// Requires every word of the watchlist name to appear as a whole word in the
// contact name — a bit conservative (won't match "Margaret A. Brunn" against
// a contact recorded as just "M. Brunn") but the alternative (partial-word
// match) false-matched too often on very common names in testing.
// Returns a de-duplicated array of {worstLandlord, matchedName} objects.
function checkWorstLandlordMatches(contactRows){
  if(!Array.isArray(contactRows)) return [];
  const matches = [];
  const seen = new Set();
  contactRows.forEach(r => {
    const candidates = [
      [r.firstname, r.middleinitial, r.lastname].filter(Boolean).join(' '),
      r.corporationname
    ].filter(Boolean).map(normalizeName);
    WORST_LANDLORDS.forEach(bad => {
      if(seen.has(bad.rank)) return;
      const badWords = normalizeName(bad.name).split(' ').filter(w => w.length >= 2);
      if(!badWords.length) return;
      for(const cand of candidates){
        const candWords = new Set(cand.split(' '));
        if(badWords.every(w => candWords.has(w))){
          matches.push({
            worstLandlord: bad,
            matchedName: [r.firstname, r.middleinitial, r.lastname].filter(Boolean).join(' ') || r.corporationname
          });
          seen.add(bad.rank);
          break;
        }
      }
    });
  });
  return matches;
}

function renderWorstLandlordBanner(matches){
  if(!matches.length) return '';
  // If multiple watchlist names matched (unusual but possible when a building's
  // registered agents overlap with more than one #1-#10 spot), show the
  // highest-ranked one at the top.
  const primary = matches.slice().sort((a,b) => a.worstLandlord.rank - b.worstLandlord.rank)[0].worstLandlord;
  const primaryName = matches.find(m => m.worstLandlord.rank === primary.rank).matchedName;
  const others = matches.filter(m => m.worstLandlord.rank !== primary.rank);
  return `<div class="card full worst-landlord-banner">
      <div class="wl-title">🚨 On the ${WORST_LANDLORDS_YEAR} NYC Worst Landlord Watchlist</div>
      <div class="wl-body">
        A registered contact for this building, <strong>${esc(primaryName)}</strong>, matches
        <strong>#${primary.rank}</strong> on the Public Advocate's ${WORST_LANDLORDS_YEAR} Worst Landlord Watchlist —
        <strong>${primary.openViolations.toLocaleString()} open HPD violation${primary.openViolations===1?'':'s'}</strong>
        across <strong>${primary.buildings} building${primary.buildings===1?'':'s'}</strong>${primary.company ? ` (${esc(primary.company)})` : ''}.
        ${others.length ? `<br>Additional matches: ${others.map(m => `#${m.worstLandlord.rank} ${esc(m.worstLandlord.name)}`).join(', ')}.` : ''}
      </div>
      <div class="wl-caveat">
        Common names can false-match — confirm on the
        <a href="${WORST_LANDLORDS_URL}" target="_blank" rel="noopener">official Watchlist ↗</a>
        before treating this as definitive.
      </div>
    </div>`;
}

// DOB's official complaint category codes, from nyc.gov/assets/buildings/pdf/complaint_category.pdf (Rev. 09/21).
// The API returns numeric codes zero-padded ("04", not "4"); lettered codes are used as printed.
const DOB_COMPLAINT_CATEGORIES = {
  '01':'Accident – construction/plumbing', '02':'Accident – to public', '03':'Adjacent buildings not protected',
  '04':'After-hours work – illegal', '05':'No permit (building/PA/demolition, etc.)',
  '06':'Construction – change of grade/watercourse', '07':'Construction – change watercourse',
  '08':"Contractor's sign missing", '09':'Debris – excessive', '10':'Debris/building falling or in danger of falling',
  '11':'Demolition – no permit', '12':'Demolition – unsafe/illegal/mechanical', '13':'Elevator not ready for FDNY',
  '14':'Excavation undermining adjacent building', '15':'Fence missing/inadequate/illegal',
  '16':'Inadequate support/shoring', '17':'Material/personnel hoist – no permit', '18':'Unsafe material storage',
  '19':'Illegal mechanical demolition',
  '1A':'Illegal conversion of commercial space to dwelling units', '1B':'Illegal tree removal / topography change',
  '1C':'Disaster damage assessment request', '1D':'Con Edison referral',
  '1E':'Suspended (hanging) scaffold – no permit/dangerous', '1F':'Failed annual crane inspection',
  '1G':'Stalled construction site', '1H':'Emergency asbestos response', '1J':'Gas piping removed without permit',
  '1K':'Bowstring truss tracking complaint', '1L':'Gas utility referral', '1U':'Special operations inspection',
  '1V':'Electrical enforcement work order', '1W':'Plumbing enforcement work order',
  '1X':'Construction enforcement work order', '1Y':'Enforcement work order', '1Z':'Enforcement work order',
  '20':'Illegal work on a landmark building', '21':'Safety net/guard rail damaged or missing (tall building)',
  '22':'Safety netting missing', '23':'Sidewalk shed/scaffold inadequate, defective, or unpermitted',
  '24':'Sidewalk shed missing', '25':'Warning signs/lights missing', '26':'Watchman missing',
  '27':'Illegal auto repair', '28':'Building in danger of collapse', '29':'Building vacant, open, and unguarded',
  '2A':'Posted notice/order removed or tampered with', '2B':'Failure to comply with vacate order',
  '2C':'Smoking on construction site (banned)', '2D':'No-smoking signs missing on construction site',
  '2E':'Full demolition tracking complaint', '2F':'Building under structural monitoring',
  '2G':'Illegal advertising sign/billboard', '2H':'Second Avenue Subway construction',
  '2J':'Building destroyed (Sandy)', '2K':'Structurally compromised building', '2L':'Unsafe façade notification',
  '2M':'Monopole tracking complaint', '2N':'COVID-19 executive order', '2P':'Façade compliance inspection',
  '30':'Building shaking/vibrating, structural stability affected',
  '31':'No certificate of occupancy / contrary to C of O', '32':'Not complying with certificate of occupancy',
  '33':'Illegal commercial use', '34':'Illegal compactor room/refuse chute', '35':'Illegal curb cut/driveway/carport',
  '36':'Illegal driveway/carport', '37':'Exit blocked, locked, or improper (no secondary egress)',
  '38':'Exit door not proper', '39':'No secondary means of egress',
  '3A':'Unlicensed/illegal electrical work in progress', '3B':'Routine inspection', '3C':'Plan compliance inspection',
  '3D':'Bicycle access waiver – elevator safety', '3E':'Bicycle access waiver – alternate parking',
  '3G':'Restroom non-compliance', '3H':'DCP/BSA compliance inspection',
  '40':'Part of building falling', '41':'Part of building in danger of falling', '42':'Illegal fence',
  '43':'Structural stability affected', '44':'Illegal fireplace/wood stove', '45':'Illegal conversion',
  '46':'No permit for public assembly space', '47':'Public assembly permit not being complied with',
  '48':'Illegal residential use', '49':'Illegal storefront sign/awning/marquee',
  '4A':'Illegal hotel rooms in a residential building', '4B':'Professional certification compliance audit',
  '4E':'Stalled site tracking complaint', '4G':'Illegal conversion – no-access follow-up',
  '4H':'V.E.S.T. program inspection (DOB & NYPD)', '4J':'M.A.R.C.H. program (multi-agency) inspection',
  '4K':'Demolition tracking complaint', '4L':'High-rise construction safety tracking',
  '4M':'Low-rise construction safety tracking', '4N':'Retaining wall tracking complaint',
  '4P':'Legal/padlock tracking complaint', '4S':'Sustainability enforcement work order',
  '4W':'Woodside settlement project', '4X':'After-hours work with a permit',
  '50':'Illegal sign erection/display, danger of falling', '51':'Illegal social club',
  '52':'Inadequate sprinkler system', '53':'Illegal/improper vent or exhaust',
  '54':'Wall or retaining wall bulging/cracked', '55':'Zoning non-conforming use',
  '56':'Boiler – fumes, smoke, or carbon monoxide', '57':'Illegal boiler', '58':'Boiler defective/no permit',
  '59':'Defective/exposed electrical wiring, in progress',
  '5A':'Requested joint FDNY/DOB inspection', '5B':'Non-compliance with lightweight materials rules',
  '5C':'Structural stability impacted (new construction)', '5D':'Non-compliance – vertical enlargement rules',
  '5E':'Amusement ride accident/incident', '5F':'Compliance inspection',
  '5G':'Unlicensed/illegal work in progress', '5H':'Illegal activity', '5J':'Multi-agency joint inspection',
  '60':'Improper electrical work', '61':'Unlicensed electrical work, in progress',
  '62':'Elevator danger condition / shaft open', '63':'Elevator defective/inoperative',
  '64':'Elevator shaft open and unguarded', '65':'Illegal or defective gas hookup/piping',
  '66':'Illegal plumbing/sprinkler/standpipe work', '67':'Crane – no permit/license or unsafe',
  '68':'Unsafe or illegal crane/scaffold operation',
  '69':'Unsafe crane/scaffold installation or equipment', '6A':'Vesting inspection',
  '6B':'Homeless shelter inspection – plumbing', '6C':'Homeless shelter inspection – construction',
  '6D':'Homeless shelter inspection – electrical', '6M':'Elevator – multiple devices on property',
  '6S':'Elevator – single device, no backup', '6V':'Tenant safety inspection',
  '6W':'Tenant safety notice not posted/distributed', '6X':'Work-without-permits watch list compliance',
  '6Y':'Local law audit', '6Z':'Training compliance',
  '70':'Suspended scaffold hanging with no work in progress',
  '71':'SRO illegal work / change of occupancy', '72':'SRO change in occupancy/use', '73':'Failure to maintain building',
  '74':'Illegal commercial/manufacturing use in a residential zone', '75':'Adult establishment',
  '76':'Unlicensed/illegal plumbing work in progress', '77':'Not accessible to people with disabilities (LL58/87)',
  '78':'Privately-owned public space non-compliance', '79':'Parking-lot lights shining on building',
  '7A':'Integrity complaint referral', '7B':'Illegal commercial/manufacturing use (C1/C2 zone)',
  '7F':'Construction safety enforcement – tracking', '7G':'Construction safety enforcement – sweep',
  '7J':'Work without a permit in an occupied building', '7K':'Local Law 188 compliance inspection',
  '7L':'Tenant protection non-compliance (DOHMH referral)', '7N':'Public space compliance inspection',
  '80':'Elevator not inspected / illegal / no permit', '81':'Elevator accident', '82':'Boiler accident/explosion',
  '83':'Construction beyond or contrary to approved plans', '84':'Defective/cracking façade',
  '85':'Improper drainage / failure to retain water', '86':'Work contrary to a stop-work order',
  '87':'Requested deck safety inspection',
  '88':'Safety net/guard rail damaged or missing (lower building)', '89':'Crane/derrick/suspension accident',
  '8A':'Construction safety compliance action', '90':'Unlicensed/illegal activity',
  '91':'Site conditions endangering workers', '92':'Illegal conversion of manufacturing/industrial space',
  '93':'Requested retaining wall safety inspection', '94':'Defective/leaking plumbing, not maintained',
  '95':'Bronx 2nd-offense pilot program', '96':'Unlicensed boiler/electrical/plumbing/sign work completed',
  '97':'Referred to another agency', '98':'Referred for operations determination', '99':'Other'
};
