// NYC GeoSearch autocomplete on every address input.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Wire NYC GeoSearch autocomplete to every address input ----------
// Attached progressively — if GeoSearch is down these inputs still work as
// plain text fields. The Check-an-Address form has three fields but is fed
// by a single autocomplete on the top "ueInput" (parseInput already splits
// a picked address into house/street/borough), so we don't attach to the
// three split fields — that would fight the parser.
const _addrInputs = [
  ['ueInput', (f) => {
    // When the user picks a suggestion, split it into the three form fields.
    const props = f.properties || {};
    const boroMap = {'Manhattan':'MANHATTAN', 'Brooklyn':'BROOKLYN', 'Queens':'QUEENS', 'Bronx':'BRONX', 'Staten Island':'STATEN ISLAND'};
    const boro = boroMap[props.borough] || '';
    if(props.housenumber) document.getElementById('houseNumber').value = props.housenumber;
    if(props.street)      document.getElementById('streetName').value  = props.street;
    if(boro)              document.getElementById('borough').value     = boro;
    if(props.housenumber && props.street && boro){
      guessBanner.textContent = `Address: ${props.housenumber} ${props.street}, ${props.borough}. Not right? Edit it below.`;
      addrDetails.open = false;
    }
  }],
  ['nearbyInput', null],
  ['commuteInput', null],
  ['savedListingInput', null] // useful for the saved-listing note field too
];
_addrInputs.forEach(([id, onSelect]) => {
  const el = document.getElementById(id);
  if(el) attachGeoSearchAutocomplete(el, {onSelect});
});
