// Socrata (NYC Open Data) queries, including street-name variants for address matching.
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Socrata fetch ----------
// Optional Socrata app token for data.cityofnewyork.us. Anonymous requests
// (today's default, SOCRATA_APP_TOKEN='') share one low rate limit across
// every unauthenticated caller on the internet, which is where throttled/
// slow responses under load come from. A free token — 2 minutes at
// https://data.cityofnewyork.us/profile/edit/developer_settings — moves
// this app's requests onto their own much higher per-app limit. App tokens
// identify the calling app, not a user or a secret, so they're meant to
// ship in client-side code same as this. Paste one in below; leaving it
// blank is exactly the app's current (working) behavior.
const SOCRATA_APP_TOKEN = 'V020n6Dynd5cyjkuhxPotvkyj';
const socrataHeaders = () => SOCRATA_APP_TOKEN
  ? {'Accept':'application/json', 'X-App-Token': SOCRATA_APP_TOKEN}
  : {'Accept':'application/json'};

// Every dataset on data.cityofnewyork.us is queried the same way: build a $where/$limit/
// $order query string, GET the resource, and hand back both the rows and the exact URL
// used (so the UI can link straight to it for verification).
//
// Socrata's $where LIKE queries (especially leading-wildcard ones against tens of
// millions of rows, like 311's incident_address) can occasionally take 20s+ or simply
// never come back. A client-side timeout via AbortController caps how long any single
// dataset fetch can hang, so a slow/misbehaving dataset can't block the whole report
// forever — see fetchDataset's caller (loadDatasetSection), which already catches
// per-dataset errors and lets everything else render normally.
const SOCRATA_TIMEOUT_MS = 14000;

// Same-session cache. Watchlist, Explore and a re-run report often ask for the exact
// same URL within minutes; this hands back the earlier answer instead of another
// round trip (and another hit on the shared rate limit). Keyed by full URL, kept
// 10 minutes, failures dropped so the next try goes to the network. In-flight
// requests are shared too, so two tabs asking at once make one call.
const SOCRATA_CACHE_MS = 10 * 60 * 1000;
const SOCRATA_CACHE_MAX = 300;
const socrataCache = new Map(); // url -> {at, promise}

function socrataGet(datasetId, params, timeoutMs){
  const url = `https://data.cityofnewyork.us/resource/${datasetId}.json?${params.toString()}`;
  const hit = socrataCache.get(url);
  if(hit && Date.now() - hit.at < SOCRATA_CACHE_MS){
    // Fresh copies, so a caller that sorts or edits rows can't change another's.
    return hit.promise.then(copyResult);
  }
  const promise = socrataFetch(url, timeoutMs);
  socrataCache.set(url, {at: Date.now(), promise});
  if(socrataCache.size > SOCRATA_CACHE_MAX) socrataCache.delete(socrataCache.keys().next().value);
  promise.catch(() => { if(socrataCache.get(url)?.promise === promise) socrataCache.delete(url); });
  return promise.then(copyResult);
}

const copyResult = r => ({rows: Array.isArray(r.rows) ? r.rows.map(row => ({...row})) : r.rows, url: r.url});

// Open Data answers 429 (rate limited) or a 5xx now and then under load. One retry
// after a short pause usually gets through; it stays inside the same overall timeout.
const SOCRATA_RETRY_MS = 1200;
const socrataRetryable = status => status === 429 || status === 502 || status === 503 || status === 504;

async function socrataFetch(url, timeoutMs = SOCRATA_TIMEOUT_MS){
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try{
    let res = await fetch(url, {headers: socrataHeaders(), signal: controller.signal});
    if(socrataRetryable(res.status)){
      await new Promise(r => setTimeout(r, SOCRATA_RETRY_MS));
      res = await fetch(url, {headers: socrataHeaders(), signal: controller.signal});
    }
    if(!res.ok){
      throw new Error(res.status === 429
        ? 'NYC Open Data is rate-limiting requests right now. Try again in a minute.'
        : `HTTP ${res.status}`);
    }
    return {rows: await res.json(), url};
  }catch(e){
    if(e.name === 'AbortError') throw new Error('This took too long to load and was skipped.');
    throw e;
  }finally{
    clearTimeout(timer);
  }
}

// Address matching. A bare `like '%5%'` also matches 15th Avenue and 1350 anything, so
// house numbers and numbered streets are matched on word boundaries. City datasets spell
// numbered streets as "5 AVENUE", "5TH AVENUE" or "FIFTH AVENUE", so all three are tried.
// Name abbreviations that city datasets store either way: "FT WASHINGTON AVENUE" or
// "FORT WASHINGTON AVENUE", "ST NICHOLAS AVENUE" or "SAINT NICHOLAS AVENUE". A trailing
// ST is already turned into STREET by streetTokens, so ST here is only ever a name.
const NAME_VARIANTS = {FT:['FT','FORT'], FORT:['FORT','FT'], ST:['ST','SAINT'], SAINT:['SAINT','ST']};

const SPELLED_ORDINALS = ['FIRST','SECOND','THIRD','FOURTH','FIFTH','SIXTH','SEVENTH','EIGHTH','NINTH','TENTH','ELEVENTH','TWELFTH'];

function ordinalSuffix(n){
  if(n % 100 >= 11 && n % 100 <= 13) return 'TH';
  return ['TH','ST','ND','RD'][n % 10] || 'TH';
}

// Matches `phrase` at the start of the field or after a space.
function wordStart(field, phrase){
  return [`upper(${field}) like '${soql(phrase)}%'`, `upper(${field}) like '% ${soql(phrase)}%'`];
}

function houseNumberClause(field, house){
  const h = `${house.toUpperCase()} `;
  return `(${[...wordStart(field, h), `upper(${field}) like '%-${soql(h)}%'`].join(' OR ')})`; // also "348-350 ..."
}

// A number is paired with the word after it ("45 STREET"). Other 1-2 character tokens
// are joined to a neighbour, since on their own they match almost everything.
function streetClauses(field, tokens){
  const clauses = [];
  const rest = [...tokens];
  while(rest.length){
    let t = rest.shift();
    if(/^\d+$/.test(t) && rest.length){
      const next = rest.shift();
      const n = Number(t);
      const forms = [t, `${t}${ordinalSuffix(n)}`, SPELLED_ORDINALS[n-1]].filter(Boolean);
      clauses.push(`(${forms.flatMap(f => wordStart(field, `${f} ${next}`)).join(' OR ')})`);
      continue;
    }
    if(NAME_VARIANTS[t] && rest.length){
      const next = rest.shift();
      clauses.push(`(${NAME_VARIANTS[t].map(v => `upper(${field}) like '%${soql(`${v} ${next}`)}%'`).join(' OR ')})`);
      continue;
    }
    if(t.length < 3 && rest.length) t = `${t} ${rest.shift()}`;
    clauses.push(`upper(${field}) like '%${soql(t)}%'`);
  }
  return clauses;
}

// 311 stores clean "<number> <street>" addresses, so an exact match on each spelling is
// both precise and fast (about 1s, against 30s for the equivalent wildcard search).
function streetForms(tokens){
  let forms = [''];
  tokens.forEach((t, i) => {
    const n = Number(t);
    const options = /^\d+$/.test(t) && i + 1 < tokens.length
      ? [t, `${t}${ordinalSuffix(n)}`, SPELLED_ORDINALS[n-1]].filter(Boolean)
      : (NAME_VARIANTS[t] || [t]);
    forms = forms.flatMap(f => options.map(o => f ? `${f} ${o}` : o));
  });
  return forms;
}

function isFullStreetName(tokens){
  const type = tokens[tokens.length - 1];
  return tokens.length > 1 && Object.values(STREET_TYPE_MAP).includes(type)
    && !(type === 'STREET' && /^\d/.test(tokens[0]));
}

async function fetchDataset(ds, ctx){
  // Exact street spellings answer in under a second. An incomplete name that finds nothing
  // ("Lenox", or "72 Street" without East or West) falls back to the slow wildcard search.
  if(ds.exactFirst && ctx.streetTokens.length){
    const exact = await queryDataset(ds, ctx, true);
    if(exact.rows.length || isFullStreetName(ctx.streetTokens)) return exact;
  }
  return queryDataset(ds, ctx, false);
}

async function queryDataset(ds, ctx, exactStreet){
  const clauses = [];
  if(ds.exactAddress && ctx.houseNumber && ctx.streetTokens.length){
    const house = ctx.houseNumber.toUpperCase();
    const list = streetForms(ctx.streetTokens).map(f => `'${soql(`${house} ${f}`)}'`);
    clauses.push(`${ds.streetField} in(${list.join(',')})`);
  } else if(ds.addressIsFull){
    if(ctx.houseNumber) clauses.push(houseNumberClause(ds.streetField, ctx.houseNumber));
    clauses.push(...streetClauses(ds.streetField, ctx.streetTokens));
  } else {
    if(ds.houseField) clauses.push(`upper(${ds.houseField})='${soql(ctx.houseNumber.toUpperCase())}'`);
    if(ds.streetField && exactStreet) clauses.push(`${ds.streetField} in(${streetForms(ctx.streetTokens).map(f => `'${soql(f)}'`).join(',')})`);
    else if(ds.streetField) clauses.push(...streetClauses(ds.streetField, ctx.streetTokens));
  }
  if(ds.boroField && ctx.borough){
    const boroVal = ds.boroTransform ? ds.boroTransform(ctx.borough) : ctx.borough;
    if(boroVal) clauses.push(`${ds.boroField}='${soql(boroVal)}'`);
  }

  const params = new URLSearchParams({'$where': clauses.join(' AND '), '$limit': String(ds.limit)});
  if(ds.order) params.set('$order', ds.order);
  const {rows, url} = await socrataGet(ds.id, params);
  const truncated = rows.length === ds.limit; // before keepRow drops any
  const kept = ds.keepRow ? rows.filter(r => ds.keepRow(r, ctx)) : rows;
  if(ds.sortRows) kept.sort(ds.sortRows);
  return {rows: kept, url, truncated};
}

function fetchContactsForRegistration(regId){
  const params = new URLSearchParams({'$where': `registrationid='${soql(regId)}'`, '$limit': '50'});
  return socrataGet(CONTACTS.id, params);
}
