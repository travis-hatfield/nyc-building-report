# NYC Apartment Search

Check a building's public record, browse affordable housing, and shortlist
listings from a daily apartment scout. Live at https://nyc-building-report.vercel.app

## Layout
| Path | What is in it |
|---|---|
| `index.html` | Page markup and tabs |
| `css/styles.css` | All styles |
| `js/app/` | Building reports, search, watchlist, renter tools, nearby, accounts (one file per feature) |
| `js/scout.js` | Scout tab |
| `js/affordable-live.js` | Housing lotteries and re-rentals |
| `js/planner*.js` | Layout planner |
| `api/` | Vercel serverless functions |
| `tests/` | Node test scripts |
| `.github/workflows/watch.yml` | Scheduled page watcher and building alerts |

## How js/app/ loads
The files in `js/app/` are plain scripts, not modules. They share one global scope, so a
function in one file can call one in another, and index.html must load them in order:
`core` first, `datasets` after `render` (its entries point at render functions), and any
file that runs code on load after the files that code needs. Add a new file to index.html,
or `npm test` fails. Run `npm test` after moving code between files: it fails on any
load-time error.

## Run
    python3 -m http.server 8765    # pages only; api/ needs Vercel

## Test
    npm install
    npm test

## Cache busting
index.html loads every local script and stylesheet as `file?v=<hash of the file>`.
After changing a file under `js/` or `css/`, run `npm run versions`. `npm test` (and the
Tests workflow on every pull request) fails while any `?v=` is stale.

## Building alerts
`api/building-alerts.js` checks Watchlist buildings for new HPD violations and complaints about
every 6 hours (pinged by the watch workflow) and shows them in the Watchlist tab. It needs the
same Upstash Redis variables as the affordable feed. Email is optional: set `RESEND_API_KEY` and
`ALERT_FROM_EMAIL` (a sender on a domain verified in Resend) to email confirmed addresses.

## Deploy
Merging to `main` deploys to Vercel.
