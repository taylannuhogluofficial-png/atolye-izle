# Atölye İzle

Watches the public news feeds, YouTube channels and admissions pages of the graduate programmes listed in
`sources.json`, every 10 minutes on GitHub Actions, and sends a phone notification through [ntfy](https://ntfy.sh)
for everything new. `feed.json` holds the newest findings for the Atölye site.

- `izle.mjs`: the watcher (Node 20, no dependencies). `node izle.mjs --dry` looks and prints, sends and writes nothing.
- `sources.json`: what to watch (`rss`, `youtube` or `page`; a page is compared line by line around its `anchor` text).
- The ntfy topic is the repository secret `NTFY_TOPIC`. A new source is only remembered on its first run, never announced.

## aktar.mjs

Some sources refuse requests from Cloudflare, where the Atölye site runs: Forex Factory's weekly calendar and Google News
searches (Anthropic and Meta AI announcements, Reuters). The workflow fetches them here once an hour into `aktar.json`,
which the site reads from raw.githubusercontent.com.
