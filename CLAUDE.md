# NYC Apartment Search

Static site (index.html, js/, css/; main app code in js/app/, one file per feature) plus Vercel functions in api/. No build step.
Deployed on Vercel. Data comes from NYC Open Data, queried in the browser.

## Run and test
- Serve locally: `python3 -m http.server 8765` (api/ functions do not run this way).
- Tests: `npm install`, then `npm test`. See README.md for the file layout.

## Working rules
- Branch for each change and open a pull request. Ask before merging to main.
- After changing any js/ or css/ file, run `npm run versions` (sets each `?v=` in index.html to the file hash; `npm test` fails if one is stale).
- Add a smoke test for any bug that was not obvious from the code.
- Check address matching against live data: numbered streets appear as 5, 5TH and FIFTH.

## Backlog
- (empty)
