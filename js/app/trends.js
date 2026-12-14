// TRENDS: the "Trends at a glance" card at the top of a building report.
// Yearly bars for HPD violations, HPD complaints and 311 requests, a monthly
// complaint heatmap, and the open-violation class split. Built from the rows
// the report already fetched (no extra queries), as plain HTML so it reflows
// on phones without an SVG viewBox shrinking the labels.

const TREND_SERIES = [
  {key:'violations',    label:'HPD violations', color:'var(--line-blue)',   dateOf: r => r.novissueddate || r.inspectiondate},
  {key:'hpdComplaints', label:'HPD complaints', color:'var(--line-orange)', dateOf: r => r.received_date},
  {key:'threeOneOne',   label:'311 requests',   color:'var(--line-red)',    dateOf: r => r.created_date}
];
const TREND_MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

// Counts per year for one dataset. When the fetch hit its row limit, the oldest
// year in the result is only partly covered, so it's reported as the series'
// first complete year + 1 and dropped from the chart range.
function trendYearCounts(rows, dateOf, truncated){
  const counts = {};
  let min = Infinity;
  rows.forEach(r => {
    const y = getYear(dateOf(r));
    if(!y) return;
    counts[y] = (counts[y] || 0) + 1;
    if(y < min) min = y;
  });
  return {counts, firstFull: min === Infinity ? null : (truncated ? min + 1 : min)};
}

// Year range for the chart: the last 8 years, trimmed at the front while no
// series has a complete count for that year. Each series still only draws bars
// from its own first complete year (see renderTrends), so one truncated feed
// such as 311 doesn't hide the other feeds' older years.
function trendYearRange(series, nowYear){
  const has = y => series.some(s => s.firstFull && y >= s.firstFull && (s.counts[y] || 0) > 0);
  let start = nowYear - 7;
  while(start < nowYear && !has(start)) start++;
  const years = [];
  for(let y = start; y <= nowYear; y++) years.push(y);
  return years;
}

function trendMonthGrid(rows, nowYear){
  const grid = {};
  for(let y = nowYear - 2; y <= nowYear; y++) grid[y] = new Array(12).fill(0);
  rows.forEach(({d}) => {
    const t = d ? new Date(d) : null;
    if(!t || isNaN(t)) return;
    const y = t.getFullYear();
    if(grid[y]) grid[y][t.getMonth()]++;
  });
  return grid;
}

function renderTrends(resultsByKey, nowDate){
  const now = nowDate || new Date();
  const nowYear = now.getFullYear();
  const series = TREND_SERIES.map(s => {
    const ds = DATASETS.find(d => d.key === s.key);
    const rows = (resultsByKey[s.key] && resultsByKey[s.key].rows) || [];
    const truncated = !!ds && rows.length === ds.limit;
    return {...s, rows, truncated, ...trendYearCounts(rows, s.dateOf, truncated)};
  });
  const total = series.reduce((n, s) => n + s.rows.length, 0);
  if(!total) return `<p class="empty">No violations, complaints or 311 requests on file to chart.</p>`;

  const years = trendYearRange(series, nowYear);
  const max = Math.max(1, ...years.flatMap(y => series.map(s => (s.truncated && y < s.firstFull) ? 0 : (s.counts[y] || 0))));
  const bars = years.map(y => `
      <div class="tr-col">
        <div class="tr-bars">${series.map(s => {
          if(s.truncated && y < s.firstFull) return `<span class="tr-bar tr-na" title="${s.label}, ${y}: older records not returned"></span>`;
          const n = s.counts[y] || 0;
          return `<span class="tr-bar" style="height:${(n / max * 100).toFixed(1)}%;background:${s.color}" title="${s.label}, ${y}: ${n}"><b>${n || ''}</b></span>`;
        }).join('')}</div>
        <span class="tr-year">'${String(y).slice(2)}${y === nowYear ? '*' : ''}</span>
      </div>`).join('');
  // Screen readers get the numbers as text in place of the bars.
  // Built only from fixed labels and numbers, so it needs no escaping.
  const barsLabel = series.map(s => `${s.label} by year: ` +
    years.filter(y => !(s.truncated && y < s.firstFull)).map(y => `${y}, ${s.counts[y] || 0}`).join('; ')).join('. ');
  const legend = series.map(s => `<span><i style="background:${s.color}"></i>${s.label}</span>`).join('');

  // Heatmap: HPD complaints + 311, the two "tenants calling about problems" feeds.
  const calls = [
    ...series[1].rows.map(r => ({d: series[1].dateOf(r)})),
    ...series[2].rows.map(r => ({d: series[2].dateOf(r)}))
  ];
  const grid = trendMonthGrid(calls, nowYear);
  const heatMax = Math.max(1, ...Object.values(grid).flat());
  const heatLevel = n => n === 0 ? 0 : Math.min(4, Math.ceil(n / heatMax * 4));
  let peak = {n: 0};
  Object.entries(grid).forEach(([y, arr]) => arr.forEach((n, i) => { if(n > peak.n) peak = {n, label: `${TREND_MONTHS[i]} ${y}`}; }));
  const heatTotal = Object.values(grid).flat().reduce((a, b) => a + b, 0);
  const heatLabel = `HPD complaints and 311 requests by month since January ${nowYear - 2}: ${heatTotal} in all` +
    (peak.n ? `, busiest month ${peak.label} with ${peak.n}.` : '.');
  const heat = `<div class="tr-heat" role="img" aria-label="${heatLabel}">
      <span></span>${TREND_MONTHS.map(m => `<span class="tr-m">${m[0]}</span>`).join('')}
      ${Object.entries(grid).map(([y, arr]) => `<span class="tr-hy">${y}</span>` +
        arr.map((n, i) => `<i class="lv${heatLevel(n)}" title="${TREND_MONTHS[i]} ${y}: ${n}"></i>`).join('')).join('')}
    </div>`;

  // Open violations by class.
  const open = series[0].rows.filter(r => r.violationstatus === 'Open');
  const cls = ['A','B','C'].map(c => ({c, n: open.filter(r => r.class === c).length}));
  const classColor = {A:'var(--line-green)', B:'var(--line-yellow)', C:'var(--line-red)'};
  const classWord = {A:'non-hazardous', B:'hazardous', C:'immediately hazardous'};
  const split = open.length
    ? `<div class="tr-split" aria-hidden="true">${cls.filter(x => x.n).map(x => `<span style="width:${x.n / open.length * 100}%;background:${classColor[x.c]}" title="Class ${x.c}: ${x.n}"></span>`).join('')}</div>
       <div class="tr-legend">${cls.map(x => `<span><i style="background:${classColor[x.c]}"></i>Class ${x.c} (${classWord[x.c]}): <b>${x.n}</b></span>`).join('')}</div>`
    : `<p class="empty" style="padding:4px 0;">No open violations right now.</p>`;

  const partial = series.filter(s => s.truncated).map(s => s.label);
  const note = `* ${nowYear} is year to date.` + (partial.length
    ? ` ${partial.join(' and ')} ${partial.length === 1 ? 'shows' : 'show'} only the most recent records the city returns, so its bars start at the first full year returned.`
    : '');

  return `
    <div class="tr-grid">
      <div>
        <h3 class="tr-h">By year</h3>
        <div class="tr-chart" role="img" aria-label="${barsLabel}">${bars}</div>
        <div class="tr-legend">${legend}</div>
      </div>
      <div>
        <h3 class="tr-h">Calls by month</h3>
        <p class="hint" style="margin:0 0 8px;">HPD complaints plus 311 requests. Darker means more.</p>
        ${heat}
        <h3 class="tr-h" style="margin-top:18px;">Open violations by class</h3>
        ${split}
      </div>
    </div>
    <p class="hint">${note}</p>`;
}
