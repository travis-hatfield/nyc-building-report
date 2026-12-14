// Trends at a Glance: a busy building hits the row limit on every feed, and 311
// (200 rows) can cover only the current year. That once collapsed the whole
// yearly chart to a single year; each feed must keep its own range instead.
import fs from 'node:fs';
import vm from 'node:vm';

let pass = 0, fail = 0;
const check = (name, ok) => { ok ? pass++ : fail++; console.log(`  ${ok ? 'ok' : 'FAIL'} — ${name}`); };

const ctx = {DATASETS: [
  {key:'violations', limit:2000}, {key:'hpdComplaints', limit:300}, {key:'threeOneOne', limit:200}
]};
vm.createContext(ctx);
const core = fs.readFileSync(new URL('../js/app/core.js', import.meta.url), 'utf8');
vm.runInContext(core.slice(core.indexOf('function getYear('), core.indexOf('function getYearRange(')), ctx);
vm.runInContext(fs.readFileSync(new URL('../js/app/trends.js', import.meta.url), 'utf8'), ctx);

const rows = (n, years, field, extra = {}) =>
  Array.from({length:n}, (_, i) => ({[field]: `${years[i % years.length]}-03-15T00:00:00.000`, ...extra}));
const results = {
  violations:    {rows: rows(2000, [2018,2019,2020,2021,2022,2023,2024,2025,2026], 'novissueddate')},
  hpdComplaints: {rows: rows(300, [2023,2024,2025,2026], 'received_date')},
  threeOneOne:   {rows: rows(200, [2026], 'created_date')}
};
const html = ctx.renderTrends(results, new Date(2026, 11, 14));

console.log('\nTrends: truncated feeds keep their own year range');
check('chart still spans the last 8 years', html.includes(">'19<") && html.includes(">'26*<"));
check('violations drawn for 2020', /HPD violations, 2020: \d+/.test(html));
check('311 has no bar for 2025 (not returned)', html.includes('311 requests, 2025: older records not returned'));
check('the partial oldest violations year is not drawn', !/HPD violations, 2018: \d/.test(html));

console.log(`\n${pass} passed, ${fail} failed`);
if(fail) process.exit(1);
