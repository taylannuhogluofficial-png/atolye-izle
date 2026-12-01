// Atölye Aktar: sources the Atölye site (taylannuhoglu.com/haberler) cannot reach from Cloudflare, which they refuse,
// fetched here on GitHub once an hour and kept in aktar.json for the site to read from raw.githubusercontent.com:
//   ff     this week's economic calendar (Forex Factory)
//   copom  Brazil's Copom statements (the central bank's own list, which often refuses automated readers)
//   gnews  Google News searches: Anthropic and Meta AI announcements, Reuters world and business, Copom news
// No dependencies, Node 20+. Skips the run when aktar.json is less than 55 minutes old.
import fs from 'node:fs';

const FILE = 'aktar.json';
const old = (() => { try { return JSON.parse(fs.readFileSync(FILE, 'utf8')); } catch { return {}; } })();
if (old.updated && Date.now() - Date.parse(old.updated) < 55 * 60e3 && !process.argv.includes('--now')) { console.log('aktar: fresh enough'); process.exit(0); }

const UA = { 'user-agent': 'Mozilla/5.0 (compatible; AtolyeHaberler/1.0; +https://taylannuhoglu.com)', accept: '*/*' };
const gnews = (q, lang) => `https://news.google.com/rss/search?q=${encodeURIComponent(q)}&${lang === 'tr' ? 'hl=tr&gl=TR&ceid=TR:tr' : 'hl=en-US&gl=US&ceid=US:en'}`;
const GNEWS = { anthropic: gnews('site:anthropic.com', 'en'), meta: gnews('site:ai.meta.com/blog', 'en'),
  'reuters-world': gnews('site:reuters.com world', 'en'), copom: gnews('Copom Selic Banco Central do Brasil', 'en'), 'reuters-business': gnews('site:reuters.com business', 'en') };

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
const decode = s => String(s || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[0-9a-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : +e.slice(1)) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ').trim();
const tag = (x, n) => { const m = x.match(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, 'i')); return m ? m[1] : ''; };
const items = xml => [...xml.matchAll(/<item[\s>][\s\S]*?<\/item>/gi)].map(m => {
  const d = Date.parse(decode(tag(m[0], 'pubDate')));
  return { title: decode(tag(m[0], 'title')), link: decode(tag(m[0], 'link')), date: isNaN(d) ? null : new Date(d).toISOString() };
}).filter(i => i.title).sort((a, b) => (b.date || '').localeCompare(a.date || '')).slice(0, 20);
async function get(url) { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(25000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r; }

const out = { updated: new Date().toISOString(), ff: old.ff || null, copom: old.copom || null, gnews: old.gnews || {} };
try { out.ff = await (await get('https://nfs.faireconomy.media/ff_calendar_thisweek.json')).json(); } catch (e) { console.log('aktar: ff', e.message); }
try {
  const j = await (await get('https://www.bcb.gov.br/api/servico/sitebcb/copom/comunicados?quantidade=10')).json();
  out.copom = (j.conteudo || []).map(c => ({ title: c.titulo, link: `https://www.bcb.gov.br/publicacoes/comunicadoscopom/${c.nro_reuniao}`, date: c.dataReferencia + 'T21:30:00Z' }));
} catch (e) { console.log('aktar: copom', e.message); }
for (const [k, u] of Object.entries(GNEWS)) {
  try { out.gnews[k] = items(await (await get(u)).text()); } catch (e) { console.log('aktar:', k, e.message); }
}
fs.writeFileSync(FILE, JSON.stringify(out));
console.log(`aktar: ff ${out.ff ? out.ff.length : 'none'}, copom ${out.copom ? out.copom.length : 'none'}, ${Object.entries(out.gnews).map(([k, v]) => `${k} ${v.length}`).join(', ')}`);
