# NYC Apartment Search

Static site (index.html, js/, css/) plus Vercel functions in api/. No build step.
Deployed on Vercel. Data comes from NYC Open Data, queried in the browser.

## Run and test
- Serve locally: `python3 -m http.server 8765` (api/ functions do not run this way).
- Tests: `node tests/smoke.mjs`, `node tests/planner.test.mjs`, `node tests/watch.test.mjs`, `node tests/scout.test.mjs`.
- tests/smoke.mjs needs jsdom: `npm install --no-save jsdom`.

## Working rules
- Branch for each change and open a pull request. Ask before merging to main.
- Bump the `?v=` on a script tag in index.html when you change that file.
- Add a smoke test for any bug that was not obvious from the code.
- Check address matching against live data: numbered streets appear as 5, 5TH and FIFTH.

## Backlog
- [ ] 8 "What's Nearby" smoke tests fail (predates December 2026). Find out whether the test or the feature is wrong.
- [ ] Exact 311 matching misses addresses stored with a different street spelling (FT vs FORT, ST vs SAINT).
- [ ] Load jsdom through devDependencies and add an `npm test` script.
