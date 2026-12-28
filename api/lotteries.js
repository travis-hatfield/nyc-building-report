// Vercel serverless function: GET /api/lotteries
// Open rental lotteries from NYC Housing Connect, with the rent and income limits of each
// unit type. Browsers can't read this API from another site, so it runs here and is cached.
const API = 'https://a806-housingconnectapi.nyc.gov/HPDPublicAPI/api/';
const SIZES = { 'studio': 'Studio', '1 bedroom': '1 BR', '2 bedroom': '2 BR', '3 bedroom': '3 BR' };
const SEARCH = { UnitTypes: [], NearbyPlaces: [], NearbySubways: [], Amenities: [], Applied: null, HPDUserId: null, Boroughs: [], Neighborhoods: [], HouseholdSize: null, Income: '', HouseholdType: 1, OwnerTypes: [], PreferanceTypes: [], LotteryTypes: [], Min: null, Max: null, RentalSubsidy: null };

const money = (t) => { const m = /\$?\s*([\d,]+(?:\.\d+)?)/.exec(t || ''); return m ? Number(m[1].replace(/,/g, '')) : null; };
const cells = (html) => [...(html || '').matchAll(/<td>([\s\S]*?)<\/td>/g)].map((m) => m[1].replace(/<[^>]+>/g, '').trim());

async function getJSON(path, ms, opts) {
  const r = await fetch(API + path, { ...opts, signal: AbortSignal.timeout(ms) });
  if (!r.ok) throw new Error(`Housing Connect answered ${r.status}`);
  return r.json();
}

// The search lists every open lottery; the "latest" list is shorter. Either one can fail,
// so use whatever answers and only give up when both do.
async function openLotteries() {
  const [search, latest] = await Promise.allSettled([
    getJSON('Lottery/SearchLotteries', 20000, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(SEARCH) }),
    getJSON('Lottery/GetLatestLotteries', 20000),
  ]);
  if (search.status === 'rejected' && latest.status === 'rejected') throw search.reason;
  const found = new Map();
  const all = [...((search.value && search.value.rentals) || []), ...(latest.value || [])];
  all.forEach((x) => { if (!found.has(x.lotteryId)) found.set(x.lotteryId, x); });
  return { list: [...found.values()], complete: search.status === 'fulfilled' };
}

function parseUnits(tiers) {
  const units = [];
  (tiers || []).forEach((tier) => (tier.unitTypes || []).forEach((u) => {
    const ranges = cells(u.annualHouseholdIncome);
    units.push({
      unitSize: SIZES[(u.unitSize || '').toLowerCase()] || u.unitSize || '?',
      rent: money(u.monthlyRent),
      ami: money(tier.ami),
      limits: cells(u.householdSize).map((c, i) => {
        const [min, max] = (ranges[i] || '').split('-');
        return { hh: Number((/\d+/.exec(c) || [])[0]), min: money(min), max: money(max) };
      }).filter((l) => l.hh),
    });
  }));
  return units;
}

async function details(s) {
  const id = s.lotteryId;
  const [ad, tiers] = await Promise.all([
    getJSON(`Lottery/GetLotteryAdvertisement?lotteryId=${id}`, 15000),
    getJSON(`LotteryConfig/GetAdvertisement4Rent?lotteryid=${id}`, 15000),
  ]);
  const b = (ad.lotteryBuildings || [])[0] || {};
  return {
    id,
    name: (ad.lotteryName || s.lotteryName || '').trim(),
    address: [b.address, b.city].filter(Boolean).join(', '),
    borough: (s.borough || '').trim(),
    neighborhood: (s.neighborhood || '').trim(),
    deadline: (ad.endDate || '').slice(0, 10),
    endsInDays: Number.isFinite(s.endIn) ? s.endIn : null,
    units: parseUnits(tiers),
  };
}

module.exports = async (req, res) => {
  try {
    const { list, complete } = await openLotteries();
    const lotteries = [];
    for (let i = 0; i < list.length; i += 8) {
      const batch = await Promise.allSettled(list.slice(i, i + 8).map(details));
      batch.forEach((r) => { if (r.status === 'fulfilled') lotteries.push(r.value); });
    }
    if (list.length && !lotteries.length) throw new Error('Housing Connect returned no lottery details');
    const partial = !complete || lotteries.length < list.length;
    // A partial answer is kept only briefly, so the full list comes back soon after a hiccup.
    res.setHeader('Cache-Control', partial ? 'public, s-maxage=120' : 'public, s-maxage=1800, stale-while-revalidate=21600');
    res.status(200).json({ lotteries, partial });
  } catch (e) {
    res.setHeader('Cache-Control', 'no-store');
    res.status(502).json({ error: e.message || 'Housing Connect unavailable' });
  }
};
module.exports.parseUnits = parseUnits;
