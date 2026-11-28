// Atölye İzle: watches the news feeds, YouTube channels and admissions pages of the graduate programmes in
// sources.json and sends a phone notification (ntfy) for everything new. Runs every 10 minutes on GitHub Actions
// (.github/workflows/izle.yml); no dependencies, Node 20+.
//   sources.json  what to watch: { id, programs, school, label, kind: rss | youtube | page, url, anchor }
//   state.json    what has been seen: item ids per feed, the text of each watched page
//   feed.json     the newest 400 findings, read by the Atölye site (Yüksek Lisans → Yenilikler)
// A source seen for the first time is only remembered, never announced, so adding sources sends no flood.
import fs from 'node:fs';

const TOPIC = process.env.NTFY_TOPIC || '';
const DRY = process.argv.includes('--dry');          // look and report, but send nothing and write nothing
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126 Safari/537.36';
const read = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const sources = read('sources.json', { sources: [] }).sources;
const state = read('state.json', { seen: {}, pages: {}, fails: {} });
const feed = read('feed.json', { items: [] });
state.seen ||= {}; state.pages ||= {}; state.fails ||= {};

// ---------- reading ----------
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ').trim();
const tag = (x, n) => { const m = x.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); return m ? m[1] : ''; };
function items(xml) {
  const out = [];
  for (const m of xml.matchAll(/<(item|entry)[\s>][\s\S]*?<\/\1>/gi)) {
    const x = m[0];
    let link = decode(tag(x, 'link')); if (!link) { const h = x.match(/<link[^>]*href="([^"]+)"/i); link = h ? h[1] : ''; }
    const id = decode(tag(x, 'guid') || tag(x, 'id') || tag(x, 'yt:videoId')) || link;
    const date = decode(tag(x, 'pubDate') || tag(x, 'published') || tag(x, 'updated') || tag(x, 'dc:date'));
    const title = decode(tag(x, 'title') || tag(x, 'media:title'));
    if (title && id) out.push({ id, title, link: link.trim(), date: isNaN(Date.parse(date)) ? '' : new Date(date).toISOString() });
  }
  return out;
}
// a page as plain text lines, cut to the part around its anchor text when one is given
function pageText(html, anchor) {
  const body = html.replace(/<(script|style|noscript|svg|nav|footer|header)[\s\S]*?<\/\1>/gi, ' ').replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<\/(p|div|li|h\d|tr|section|article|br)>|<br\s*\/?>/gi, '\n');
  // iCal files stamp every download (DTSTAMP and the like): those lines are not news
  let lines = body.split('\n').map(decode).filter(l => l.length > 2 && !/^(DTSTAMP|LAST-MODIFIED|CREATED|X-WR-|PRODID)/.test(l));
  if (anchor) { anchor = decode(anchor); const i = lines.findIndex(l => l.includes(anchor)); if (i >= 0) lines = lines.slice(Math.max(0, i - 40), i + 160); }
  return lines.join('\n').slice(0, 30000);
}
// a network failure (not an HTTP error) gets one more try a few seconds later
async function get(url) {
  try { return await get1(url); }
  catch (e) { if (/HTTP \d/.test(e.message)) throw e; await new Promise(ok => setTimeout(ok, 4000)); return get1(url); }
}
async function get1(url) {
  const ctl = new AbortController(), t = setTimeout(() => ctl.abort(), 25000);
  try {
    const r = await fetch(url, { headers: { 'user-agent': UA, accept: '*/*' }, signal: ctl.signal, redirect: 'follow' });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    return await r.text();
  } finally { clearTimeout(t); }
}

// ---------- telling ----------
async function notify(s, title, body, link) {
  if (DRY || !TOPIC) { console.log(`  → ${s.school} · ${title}\n    ${body}\n    ${link}`); return; }
  // ntfy's JSON form carries Turkish letters in the title as they are
  const r = await fetch('https://ntfy.sh/', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({
    topic: TOPIC, title: `${s.school} · ${title}`.slice(0, 200), message: body.slice(0, 3500), click: link || s.url,
    tags: [s.kind === 'youtube' ? 'tv' : s.kind === 'page' ? 'pencil2' : 'mortar_board'], priority: s.kind === 'page' ? 4 : 3 }) }).catch(e => ({ ok: false, statusText: e.message }));
  if (!r.ok) console.log(`  ntfy failed: ${r.status || ''} ${r.statusText}`);
}

// ---------- one source ----------
async function check(s) {
  const text = await get(s.url);
  const found = [];
  if (s.kind === 'page') {
    const now = pageText(text, s.anchor), before = state.pages[s.id];
    if (before == null) { state.pages[s.id] = now; return { first: true, found }; }
    if (now === before) return { found };
    const old = new Set(before.split('\n')), added = now.split('\n').filter(l => !old.has(l) && !/^\d+$/.test(l));
    state.pages[s.id] = now;
    if (added.length) found.push({ id: `${s.id}@${Date.now()}`, title: `${s.label}: sayfa değişti`, link: s.url, date: new Date().toISOString(), detail: added.slice(0, 6).join(' · ').slice(0, 600) });
    return { found };
  }
  const its = items(text), seen = new Set(state.seen[s.id] || []), first = !state.seen[s.id];
  for (const it of its) if (!seen.has(it.id)) { if (!first) found.push(it); seen.add(it.id); }
  state.seen[s.id] = [...seen].slice(-300);   // a feed shows its newest items; 300 ids is far more than any feed holds
  return { first, found };
}

// ---------- the run ----------
const queue = sources.slice();
const results = [];
async function worker() { while (queue.length) { const s = queue.shift(); try { results.push({ s, ...(await check(s)) }); delete state.fails[s.id]; } catch (e) { state.fails[s.id] = { at: new Date().toISOString(), why: String(e.message || e), n: ((state.fails[s.id] || {}).n || 0) + 1 }; } } }
await Promise.all(Array.from({ length: 8 }, worker));

let n = 0;
for (const { s, found } of results) for (const it of found) {
  n++;
  const kind = s.kind === 'youtube' ? 'Yeni video' : s.kind === 'page' ? 'Sayfa değişti' : 'Yeni';
  await notify(s, `${kind}: ${s.label}`, it.detail || it.title, it.link);
  feed.items.unshift({ t: new Date().toISOString(), date: it.date || '', title: it.title, detail: it.detail || '', link: it.link || s.url, source: s.label, school: s.school, programs: s.programs, kind: s.kind });
}
feed.items = feed.items.slice(0, 400);
if (n) feed.updated = new Date().toISOString();   // only on news, so a quiet run changes no file and makes no commit
feed.sources = sources.length; feed.failing = Object.keys(state.fails).length;
const firsts = results.filter(r => r.first).length;
console.log(`${sources.length} sources, ${results.length} read, ${firsts} seen for the first time, ${Object.keys(state.fails).length} failing, ${n} new`);
for (const [id, f] of Object.entries(state.fails)) console.log(`  failing: ${id} (${f.n}×) ${f.why}`);
if (!DRY) {
  fs.writeFileSync('state.json', JSON.stringify(state));
  fs.writeFileSync('feed.json', JSON.stringify(feed, null, 0));
}
