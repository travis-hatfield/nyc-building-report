// Address parsing: StreetEasy URLs and free-text addresses into house number, street and borough.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- StreetEasy URL / free-text address parsing (best effort) ----------
// Strips apartment/unit/suite designators ("Apt 4B", "#4B", "Unit 12",
// "Suite 200") from an address string before it goes to a geocoder that
// only knows street-level addresses. Handles the designator appearing
// either mid-string (before a trailing ", New York, NY") or at the very end.
// A separator is required after the word, so Sterling Place and Steinway Street survive.
function stripUnitSuffix(address){
  return address
    .replace(/,?\s*\b(apt|apartment|unit|ste|suite)(?:\.?\s*#\s*|\.\s*|\s+|(?=\d))[\w-]+/gi, '')
    .replace(/,?\s*#\s*[\w-]+/g, '')
    .replace(/\s{2,}/g, ' ')
    .replace(/\s+,/g, ',')
    .trim();
}

function parseInput(raw){
  raw = raw.trim();
  const guess = {houseNumber:'', street:'', borough:''};
  const hasProtocol = /^https?:\/\//i.test(raw);
  const isUrl = hasProtocol || /streeteasy\.com|openigloo\.com/i.test(raw);

  const boroFromToken = t => {
    t = (t||'').toLowerCase();
    if(t === 'new_york' || t === 'manhattan') return 'MANHATTAN';
    if(t === 'brooklyn') return 'BROOKLYN';
    if(t === 'bronx') return 'BRONX';
    if(t === 'queens') return 'QUEENS';
    if(t.startsWith('staten')) return 'STATEN ISLAND';
    return '';
  };
  const titleCaseStreet = s => s.replace(/_/g,' ').split(' ').filter(Boolean)
    .map(w => w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()).join(' ');

  if(isUrl){
    let path = raw;
    try{ path = new URL(hasProtocol ? raw : 'https://'+raw).pathname; }
    catch(e){ /* fall back to raw string */ }
    const segments = path.split('/').filter(Boolean);

    // OpenIgloo address slug is ordered borough-neighborhood-housenumber-street-zip-unit,
    // e.g. "manhattan-clinton-426-west-49-street-10019-2b" — different order from
    // StreetEasy, so parse it off the zip/house-number anchors rather than assuming
    // the house number comes first.
    if(/openigloo\.com/i.test(raw)){
      const slug = segments[segments.length-1] || '';
      const p = slug.split('-').filter(Boolean);
      guess.borough = boroFromToken(p[0]);
      let zipIdx = -1;
      for(let i=p.length-1; i>=1; i--){ if(/^\d{5}$/.test(p[i])){ zipIdx = i; break; } }
      const streetEnd = zipIdx === -1 ? p.length : zipIdx;
      let hnIdx = -1;
      for(let i=1; i<streetEnd; i++){ if(/^\d+[a-z]?$/i.test(p[i])){ hnIdx = i; break; } }
      if(hnIdx !== -1){
        guess.houseNumber = p[hnIdx].toUpperCase();
        guess.street = titleCaseStreet(p.slice(hnIdx+1, streetEnd).join(' '));
      }
      return guess;
    }

    // find a segment that looks like an address slug: starts with digits then a separator
    let target = segments.find(seg => /^\d+[a-z]?-/i.test(seg));
    if(!target) target = segments.reverse().find(seg => /^\d+[a-z]?[-_]/i.test(seg));
    if(target){
      const parts = target.split('-').filter(Boolean);
      if(parts.length){
        guess.houseNumber = parts[0].toUpperCase();
        const boroTokenIdx = parts.findIndex(p => /^(new_york|brooklyn|bronx|queens|staten_island|statenisland)$/i.test(p));
        let streetParts = parts.slice(1, boroTokenIdx === -1 ? undefined : boroTokenIdx);
        if(boroTokenIdx !== -1){
          const bt = parts[boroTokenIdx].toLowerCase();
          if(bt === 'new_york') guess.borough = 'MANHATTAN';
          else if(bt === 'brooklyn') guess.borough = 'BROOKLYN';
          else if(bt === 'bronx') guess.borough = 'BRONX';
          else if(bt === 'queens') guess.borough = 'QUEENS';
          else guess.borough = 'STATEN ISLAND';
        }
        guess.street = streetParts.join(' ').replace(/_/g,' ')
          .split(' ').filter(Boolean)
          .map(w => w.charAt(0).toUpperCase()+w.slice(1).toLowerCase()).join(' ');
      }
    }
    // borough hint from path even without address slug
    if(!guess.borough){
      const joined = path.toLowerCase();
      if(joined.includes('brooklyn')) guess.borough = 'BROOKLYN';
      else if(joined.includes('bronx')) guess.borough = 'BRONX';
      else if(joined.includes('queens')) guess.borough = 'QUEENS';
      else if(joined.includes('staten')) guess.borough = 'STATEN ISLAND';
      else if(joined.includes('manhattan') || joined.includes('new_york') || joined.includes('/nyc/')) guess.borough = 'MANHATTAN';
    }
  } else {
    // plain address text, e.g. "241 West 113th Street, Manhattan"
    const m = raw.match(/^\s*(\d+[A-Za-z]?(?:-\d+)?)\s+(.+)$/);
    if(m){
      guess.houseNumber = m[1].toUpperCase();
      // Drop what follows the borough in a full mailing address: "Brooklyn, NY 11215, USA".
      let rest = stripUnitSuffix(m[2]).replace(/,?\s*(usa|united states)\s*$/i, '').replace(/,?\s+\d{5}(-\d{4})?\s*$/, '');
      const boroMatch = rest.match(/,?\s*\b(manhattan|brooklyn|(?:the )?bronx|queens|staten island|new york)(?:,?\s*(?:new york|ny))*\s*$/i);
      if(boroMatch){
        rest = rest.slice(0, boroMatch.index);
        const bt = boroMatch[1].toLowerCase();
        if(bt.startsWith('brooklyn')) guess.borough='BROOKLYN';
        else if(bt.endsWith('bronx')) guess.borough='BRONX';
        else if(bt.startsWith('queens')) guess.borough='QUEENS';
        else if(bt.startsWith('staten')) guess.borough='STATEN ISLAND';
        else guess.borough='MANHATTAN';
      }
      guess.street = rest.replace(/,\s*$/,'').trim();
    }
  }
  return guess;
}
