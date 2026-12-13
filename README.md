# NYC Apartment Search

Check a building's public record, browse affordable housing, and shortlist
listings from a daily apartment scout. Live at https://nyc-building-report.vercel.app

## Layout
| Path | What is in it |
|---|---|
| `index.html` | Page markup and tabs |
| `css/styles.css` | All styles |
| `js/app.js` | Building reports, search, watchlist, sync |
| `js/scout.js` | Scout tab |
| `js/affordable-live.js` | Housing lotteries and re-rentals |
| `js/planner*.js` | Layout planner |
| `api/` | Vercel serverless functions |
| `tests/` | Node test scripts |
| `.github/workflows/watch.yml` | Scheduled page watcher |

## Run
    python3 -m http.server 8765    # pages only; api/ needs Vercel

## Test
    npm install
    npm test

## Deploy
Merging to `main` deploys to Vercel.
