# Show Watchlist → Cloudflare D1

A web page can't talk to D1 directly, so a small Cloudflare Worker sits in between.
The Worker serves your page **and** the `/api/*` endpoints, so everything is one deployment.

```
public/index.html  ->  src/index.js (Worker)  ->  D1 database
```

## Setup (about 5 minutes)

Requires Node.js and a free Cloudflare account.

```bash
cd watchlist-d1
npm install -g wrangler        # or use: npx wrangler ...
wrangler login

# 1. Create the database
wrangler d1 create watchlist-db
#    Copy the printed database_id into wrangler.toml (database_id = "...")

# 2. Create the tables (in the real, remote database)
wrangler d1 execute watchlist-db --remote --file=./schema.sql

# 3. Deploy
wrangler deploy
```

Wrangler prints your URL (`https://show-watchlist.<you>.workers.dev`). Open it, create the
first account, and your data is now stored in D1.

### Test locally first (optional)
```bash
wrangler d1 execute watchlist-db --local --file=./schema.sql
wrangler dev
```

## What changed in index.html
- Data was stored in the browser's `localStorage`; it now loads/saves through the Worker API.
- Login moved to the server: passwords are hashed with PBKDF2 in the Worker, and the page
  uses a secure HttpOnly session cookie. Password hashes are no longer sent to the browser.
- The page refreshes from D1 every 15 seconds, so changes from another device appear.
- Existing browser-only data is **not** migrated automatically.

## Files
| File | Purpose |
|---|---|
| `schema.sql` | D1 tables: users, shows, genres, show_genre, watchlist, watch_history, recommendations, characters, accounts, sessions |
| `src/index.js` | Worker: auth + read/write API (column names whitelisted, queries parameterized) |
| `wrangler.toml` | Cloudflare config (paste your `database_id`) |
| `public/index.html` | Your app, patched to use the API |

## Notes
- All signed-in users share the same data (same as your original app).
- Anyone who can open the URL can create an account. If this is just for you, after
  signing up, you can block new sign-ups by removing the `/api/register` block in `src/index.js`
  and redeploying.
- To inspect data: `wrangler d1 execute watchlist-db --remote --command "SELECT * FROM shows"`
