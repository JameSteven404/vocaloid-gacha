// Build a theme's card pool from its rules file.
//   node build.mjs vocaloid                      -> rank mode (VocaDB community rating decides tiers)
//   YT_API_KEY=xxx node build.mjs vocaloid       -> subscriber mode (YouTube subscriber thresholds, like the original)
// Output data/<theme>.json = { meta, rows }, row = [vocadbId, name, altName, picture, youtubeUrl, desc, subs|null, handle|null, tier, topSongs]
//   node build.mjs vocaloid --songs              -> only refresh featured songs in the existing data file (no key needed)
//   node build.mjs vtuber | minecraft            -> YouTube-sourced packs (need YT_API_KEY in the environment or .env)
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';

const TIERS = ['N', 'R', 'SR', 'SSR', 'UR', 'LR'];
const themeId = process.argv[2] || 'vocaloid';
const theme = JSON.parse(readFileSync(new URL(`themes/${themeId}.json`, import.meta.url)));
const { source, eligibility: E, tiers } = theme;
// The key comes from the environment or a local, git-ignored .env file (YT_API_KEY=...).
const envFile = new URL('.env', import.meta.url);
if (!process.env.YT_API_KEY && existsSync(envFile)) {
  const m = readFileSync(envFile, 'utf8').match(/^\s*YT_API_KEY\s*=\s*["']?([^"'\s]+)["']?/m); // quotes optional
  if (m) process.env.YT_API_KEY = m[1];
}
const KEY = process.env.YT_API_KEY;
const excluded = {};
const drop = reason => { excluded[reason] = (excluded[reason] || 0) + 1; };
const https = u => (u || '').replace(/^http:/, 'https:');

async function getJSON(url) {
  for (let tries = 0; ; tries++) {
    const res = await fetch(url);
    if (res.ok) return res.json();
    if (tries >= 3 || res.status === 400 || res.status === 403) throw new Error(`${res.status} ${url.replace(/key=[^&]+/, 'key=***')}`);
    await new Promise(r => setTimeout(r, 2000 * (tries + 1)));
  }
}

const SYNTH = new Set(['Vocaloid', 'UTAU', 'CeVIO', 'SynthesizerV', 'OtherVoiceSynthesizer', 'NEUTRINO', 'VoiSona', 'NewType', 'Voiceroid', 'VOICEVOX', 'ACEVirtualSinger', 'AIVOICE']);
const songRow = s => {
  const pv = s.pvs.find(p => p.service === 'Youtube' && p.pvType === 'Original') || s.pvs.find(p => p.pvType === 'Original') || s.pvs[0];
  return [s.name, s.defaultName !== s.name ? s.defaultName : '', https(pv?.url) || `https://vocadb.net/S/${s.id}`,
    https(s.mainPicture?.urlThumb || pv?.thumbUrl), (s.publishDate || '').slice(0, 4)];
};
// Returns { n: synth songs counted (stops once >= need), top: best-rated 3 as [name, jpName, url, thumb, year] }.
async function synthSongs(artistId, need) {
  let n = 0;
  const top = [];
  for (let start = 0; ; start += 100) {
    const { items } = await getJSON(`https://vocadb.net/api/songs?artistId[]=${artistId}&songTypes=Original&sort=RatingScore` +
      `&start=${start}&maxResults=100&fields=Artists,PVs,MainPicture&lang=Romaji`);
    for (const s of items) {
      if (!s.artists.some(a => a.categories.includes('Vocalist') && SYNTH.has(a.artist?.artistType))) continue;
      n++;
      if (top.length < 3) top.push(songRow(s));
    }
    if ((n >= need && top.length >= 3) || items.length < 100) return { n, top };
  }
}
async function eachLimited(list, fn, label, limit = 5) {
  const out = new Array(list.length);
  let next = 0, done = 0;
  await Promise.all(Array.from({ length: limit }, async () => {
    while (next < list.length) {
      const i = next++;
      out[i] = await fn(list[i]);
      if (++done % 50 === 0) process.stdout.write(`\r${label} ${done}/${list.length}`);
    }
  }));
  console.log();
  return out;
}

// --songs: only refresh featured songs in the existing data file (VocaDB only, no YouTube key needed).
if (process.argv.includes('--songs')) {
  const file = new URL(`data/${themeId}.json`, import.meta.url);
  const data = JSON.parse(readFileSync(file));
  const info = await eachLimited(data.rows, r => synthSongs(r[0], 0), 'featured songs');
  data.rows.forEach((r, i) => { r[9] = info[i].top; });
  data.meta.songsAt = new Date().toISOString();
  writeFileSync(file, JSON.stringify(data));
  console.log(`songs added; ${data.rows.filter(r => r[9].length).length}/${data.rows.length} channels have featured songs`);
  process.exit(0);
}

// ── YouTube-sourced packs (VTuber, Minecraft): candidates from Wikidata and/or YouTube search, each channel
// verified against the theme's rules. Responses are cached in cache/ so re-running to tune rules costs no quota.
if (source.type === 'youtube') {
  if (!KEY) throw new Error('This pack needs YT_API_KEY (environment or .env)');
  mkdirSync(new URL('cache/', import.meta.url), { recursive: true });
  let units = 0;
  async function yt(path, params, cost = 1) {
    const qs = new URLSearchParams(params).toString();
    const file = new URL(`cache/${createHash('sha1').update(path + '?' + qs).digest('hex')}.json`, import.meta.url);
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    let res;
    for (let tries = 0; tries < 3; tries++) {
      res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${qs}&key=${KEY}`);
      if (res.ok || res.status === 404 || res.status === 400) break;
      if (res.status === 403) throw new Error(`YouTube 403 (quota or key): ${(await res.text()).slice(0, 300)}`);
      await new Promise(r => setTimeout(r, 1500 * (tries + 1)));
    }
    units += cost;
    const data = res.ok ? await res.json() : { error: res.status, items: [] };
    writeFileSync(file, JSON.stringify(data));
    return data;
  }

  // 1. Candidates. a) Wikidata items that are VTubers (occupation, or instance of a subclass) with a channel ID.
  const cands = new Map(); // channelId -> { wikidata, label }
  if (source.wikidataClass) {
    // Only the persona itself counts on Wikidata alone. Real people who also stream as a VTuber (instance of human)
    // and organisations still enter as candidates but must pass the keyword check like search results.
    // Persona = instance of (a subclass of) VTuber, or of a fictional character/human. Cheap to test, unlike "is an organisation".
    const q = `SELECT ?ch (SAMPLE(?l) AS ?label) (MAX(?p) AS ?persona) WHERE { { ?i wdt:P106 wd:${source.wikidataClass} } UNION { ?i wdt:P31/wdt:P279* wd:${source.wikidataClass} }
      ?i wdt:P2397 ?ch . OPTIONAL { ?i rdfs:label ?l FILTER(LANG(?l) = "ja") }
      BIND(EXISTS { ?i wdt:P31/wdt:P279* wd:${source.wikidataClass} } || EXISTS { ?i wdt:P31 ?ft . VALUES ?ft { wd:Q15632617 wd:Q95074 wd:Q15773347 wd:Q4271324 } } AS ?p) } GROUP BY ?ch`;
    const r = await fetch('https://query.wikidata.org/sparql?query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'gacha-builder/1.0' } });
    if (!r.ok) throw new Error('Wikidata ' + r.status);
    let people = 0;
    for (const b of (await r.json()).results.bindings) {
      if (!/^UC[\w-]{22}$/.test(b.ch.value)) continue;
      const persona = b.persona?.value === 'true';
      if (!persona) people++;
      cands.set(b.ch.value, { wikidata: persona, label: b.label?.value || '' });
    }
    console.log(`wikidata people/organisations needing the keyword check: ${people}`);
    console.log(`wikidata: ${cands.size}`);
  }
  // b) YouTube channel search in several languages (100 units per page).
  for (const q of source.search?.queries || []) {
    let token = '';
    for (let p = 0; p < (source.search.pages || 1); p++) {
      const r = await yt('search', { part: 'snippet', type: 'channel', q, maxResults: 50, ...(token ? { pageToken: token } : {}) }, 100);
      for (const it of r.items || []) { const id = it.snippet?.channelId || it.id?.channelId; if (id && !cands.has(id)) cands.set(id, { wikidata: false, label: '' }); }
      token = r.nextPageToken;
      if (!token) break;
    }
  }
  // c) Most-viewed videos for a query in each region: big creators surface here even when channel search misses them.
  const vs = source.videoSearch;
  for (const regionCode of vs?.regions || []) {
    const r = await yt('search', { part: 'snippet', type: 'video', q: vs.q, order: 'viewCount', regionCode, maxResults: 50 }, 100);
    for (const it of r.items || []) { const id = it.snippet?.channelId; if (id && !cands.has(id)) cands.set(id, { wikidata: false, label: '' }); }
  }
  console.log(`candidates: ${cands.size}`);

  // 2. Channel details, 50 per call: hidden count, minimum subscribers and videos, on-topic keywords.
  const ids = [...cands.keys()], info = {};
  for (let i = 0; i < ids.length; i += 50) {
    const r = await yt('channels', { part: 'snippet,statistics,contentDetails,brandingSettings,status', id: ids.slice(i, i + 50).join(','), maxResults: 50 });
    for (const c of r.items || []) info[c.id] = c;
  }
  const kw = (E.keywords || []).map(k => k.toLowerCase());
  const namePat = E.excludeNamePatterns?.length ? new RegExp(E.excludeNamePatterns.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i') : null;
  const pre = [];
  for (const id of ids) {
    const c = info[id];
    if (!c) { drop('channelNotFound'); continue; }
    if ((E.excludeChannelIds || []).includes(id)) { drop('excludedByHand'); continue; }
    if (E.excludeMadeForKids && c.status?.madeForKids) { drop('madeForKids'); continue; }
    if (namePat && namePat.test(c.snippet.title)) { drop('agencyOrClips'); continue; }
    if (E.excludeHiddenSubscribers && c.statistics.hiddenSubscriberCount) { drop('hiddenSubscribers'); continue; }
    if (Number(c.statistics.subscriberCount) < E.minSubscribers) { drop('belowMinSubscribers'); continue; }
    if (Number(c.statistics.videoCount) < E.minVideos) { drop('tooFewVideos'); continue; }
    if (kw.length && !cands.get(id).wikidata) {
      const text = [c.snippet.title, c.snippet.description, c.brandingSettings?.channel?.keywords].join(' ').toLowerCase();
      if (!kw.some(k => text.includes(k))) { drop('offTopic'); continue; }
    }
    pre.push(c);
  }
  console.log(`after channel checks: ${pre.length}`);

  // 3. Latest 50 uploads (2 units): still active, share of on-topic videos, featured = most viewed of those.
  const terms = (E.contentShare?.terms || []).map(t => t.toLowerCase());
  const checked = await eachLimited(pre, async c => {
    const up = c.contentDetails?.relatedPlaylists?.uploads;
    const pl = up ? await yt('playlistItems', { part: 'contentDetails', playlistId: up, maxResults: 50 }) : { items: [] };
    const vids = (pl.items || []).map(x => x.contentDetails.videoId);
    if (!vids.length) return { c, reason: 'noUploads' };
    const vr = await yt('videos', { part: 'snippet,statistics', id: vids.join(','), maxResults: 50 });
    const v = (vr.items || []).sort((a, b) => new Date(b.snippet.publishedAt) - new Date(a.snippet.publishedAt));
    if (!v.length) return { c, reason: 'noUploads' };
    if (E.activeWithinDays && Date.now() - new Date(v[0].snippet.publishedAt) > E.activeWithinDays * 864e5) return { c, reason: 'inactive' };
    if (terms.length) {
      const sample = v.slice(0, E.contentShare.sample || 30);
      const hit = sample.filter(x => { const t = (x.snippet.title + ' ' + (x.snippet.tags || []).join(' ')).toLowerCase(); return terms.some(k => t.includes(k)); }).length;
      if (hit / sample.length < E.contentShare.min) return { c, reason: 'offTopic' };
    }
    const top = v.reduce((a, b) => (Number(b.statistics.viewCount || 0) > Number(a.statistics.viewCount || 0) ? b : a));
    const th = top.snippet.thumbnails || {};
    return { c, featured: [[top.snippet.title, '', `https://youtu.be/${top.id}`, (th.medium || th.default || {}).url || '', top.snippet.publishedAt.slice(0, 4), Number(top.statistics.viewCount || 0)]] };
  }, 'uploads checked');

  const rowsY = [];
  for (const { c, reason, featured } of checked) {
    if (reason) { drop(reason); continue; }
    const subs = Number(c.statistics.subscriberCount), lab = cands.get(c.id).label;
    const desc = (c.snippet.description || '').replace(/\s+/g, ' ').trim();
    const th = c.snippet.thumbnails || {};
    rowsY.push([c.id, c.snippet.title, lab && lab !== c.snippet.title ? lab : '', (th.medium || th.default || {}).url || '', `https://www.youtube.com/channel/${c.id}`,
      desc.length > 110 ? desc.slice(0, 108) + '…' : desc, subs, (c.snippet.customUrl || '').replace(/^@/, '') || null, tierBySubs(subs), featured]);
  }
  rowsY.sort((a, b) => b[6] - a[6]);
  const tierCounts = Object.fromEntries(TIERS.map((t, i) => [t, rowsY.filter(r => r[8] === i).length]));
  for (const r of rowsY) console.assert(r[6] >= E.minSubscribers && tierBySubs(r[6]) === r[8], 'subscriber rule broken', r[1]);
  if (rowsY.length < 50) throw new Error(`only ${rowsY.length} cards; rules too strict or sources broken`);
  const meta = { theme: themeId, builtAt: new Date().toISOString(), mode: 'subscribers', source: 'youtube', candidates: cands.size,
    total: rowsY.length, tierCounts, excluded, rules: { eligibility: E, tiers: tiers.subscribers } };
  mkdirSync(new URL('data/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`data/${themeId}.json`, import.meta.url), JSON.stringify({ meta, rows: rowsY }));
  console.log(JSON.stringify({ total: rowsY.length, tierCounts, excluded, quotaUnitsUsed: units }, null, 1));
  console.log('top 12:', rowsY.slice(0, 12).map(r => `${r[1]} ${(r[6] / 1e6).toFixed(2)}M`).join(' · '));
  process.exit(0);
}

// 1. Candidates from VocaDB, in community-rating order.
if (source.type !== 'vocadb') throw new Error(`unknown source ${source.type}`);
const rows = [], seen = new Set();
for (let start = 0; start < source.scan; start += 100) {
  const { items } = await getJSON(`https://vocadb.net/api/artists?artistTypes=${source.artistTypes.join(',')}&sort=${source.sort}` +
    `&start=${start}&maxResults=100&fields=WebLinks,MainPicture,Description,AdditionalNames&lang=Romaji`);
  for (const a of items) {
    if (E.excludeDraft && a.status === 'Draft') { drop('draft'); continue; }
    const yt = a.webLinks.find(l => !l.disabled && /youtube\.com\/(channel\/|@|c\/|user\/)/.test(l.url)
      && !(E.excludeAutoGeneratedChannel && /auto-generated|topic/i.test(l.description)));
    if (!yt) { if (E.requireYoutube) { drop('noYoutube'); continue; } }
    const url = yt ? https(yt.url).replace('://youtube.com', '://www.youtube.com').replace(/\/(videos|featured|about)\/?$/, '') : '';
    if (E.dedupeByChannel && url && seen.has(url)) { drop('duplicateChannel'); continue; }
    seen.add(url);
    const alt = (a.additionalNames || '').split(',').map(s => s.trim()).find(s => s && s !== a.name) || '';
    const desc = (a.description || '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\s+/g, ' ').trim();
    rows.push([a.id, a.name, alt, https(a.mainPicture?.urlThumb), url, desc.length > 110 ? desc.slice(0, 108) + '…' : desc, null, null, 0]);
  }
  process.stdout.write(`\rscanned ${start + items.length}, candidates ${rows.length}`);
  if (items.length < 100) break;
}
console.log();

// 1b. Must actually make vocal-synth music: count original songs whose vocalist is a voice synth (stop at the minimum).
//     The same pass keeps the artist's top 3 synth songs (row[9]) for the "featured songs" panel.
if (E.minSynthSongs) {
  const info = await eachLimited(rows, r => synthSongs(r[0], E.minSynthSongs), 'synth songs checked');
  rows.forEach((r, i) => { r[9] = info[i].top; });
  const before = rows.length;
  rows.splice(0, rows.length, ...rows.filter((_, i) => info[i].n >= E.minSynthSongs));
  excluded.fewSynthSongs = before - rows.length;
}

let pool = rows, mode;
if (KEY) {
  // 2a. Subscriber mode: verify each channel on YouTube, then apply thresholds.
  mode = 'subscribers';
  const api = q => getJSON(`https://www.googleapis.com/youtube/v3/channels?part=snippet,statistics&${q}&key=${KEY}`);
  const idOf = u => u.match(/channel\/(UC[\w-]{22})/)?.[1];
  const byId = {};
  const ids = rows.map(r => idOf(r[4])).filter(Boolean);
  for (let i = 0; i < ids.length; i += 50) for (const c of (await api(`id=${ids.slice(i, i + 50).join(',')}`)).items || []) byId[c.id] = c;
  pool = [];
  for (const r of rows) {
    let c = byId[idOf(r[4])];
    const handle = r[4].match(/\/@([^/?]+)/)?.[1], user = r[4].match(/\/user\/([^/?]+)/)?.[1];
    if (!c && handle) c = (await api(`forHandle=${encodeURIComponent(handle)}`)).items?.[0];
    if (!c && user) c = (await api(`forUsername=${encodeURIComponent(user)}`)).items?.[0];
    if (!c) { drop('channelNotFound'); continue; }
    if (E.excludeHiddenSubscribers && c.statistics.hiddenSubscriberCount) { drop('hiddenSubscribers'); continue; }
    const subs = Number(c.statistics.subscriberCount), videos = Number(c.statistics.videoCount);
    if (subs < E.minSubscribers) { drop('belowMinSubscribers'); continue; }
    if (videos < E.minVideos) { drop('tooFewVideos'); continue; }
    r[3] = c.snippet.thumbnails?.medium?.url || r[3];
    r[4] = `https://www.youtube.com/channel/${c.id}`;
    r[6] = subs;
    r[7] = (c.snippet.customUrl || '').replace(/^@/, '') || null;
    r[8] = tierBySubs(subs);
    pool.push(r);
  }
  pool.sort((a, b) => b[6] - a[6]);
} else {
  // 2b. Rank mode: no subscriber data, so tiers are fixed shares of the community-rating ranking.
  mode = 'rank';
  const n = pool.length, counts = { LR: Math.max(3, Math.round(n * tiers.rankShare.LR)), UR: Math.max(8, Math.round(n * tiers.rankShare.UR)) };
  for (const t of ['SSR', 'SR', 'R']) counts[t] = Math.round(n * tiers.rankShare[t]);
  let i = 0;
  for (const t of ['LR', 'UR', 'SSR', 'SR', 'R']) for (let k = 0; k < counts[t]; k++) pool[i++][8] = TIERS.indexOf(t);
  for (; i < n; i++) pool[i][8] = 0;
}

function tierBySubs(subs) {
  for (let t = 5; t >= 0; t--) if (subs >= tiers.subscribers[TIERS[t]]) return t;
  return 0;
}

// Self-check: every tier rule holds for the output.
const tierCounts = Object.fromEntries(TIERS.map((t, i) => [t, pool.filter(r => r[8] === i).length]));
for (let k = 1; k < pool.length; k++) console.assert(pool[k][8] <= pool[k - 1][8], 'tiers must not increase down the ranking');
if (mode === 'subscribers') for (const r of pool) console.assert(tierBySubs(r[6]) === r[8] && r[6] >= E.minSubscribers, 'subscriber rule broken', r[1]);
if (pool.length < 100) throw new Error(`only ${pool.length} cards, rules too strict or source broken`);

const meta = { theme: themeId, builtAt: new Date().toISOString(), mode, scanned: source.scan, candidates: rows.length,
  total: pool.length, tierCounts, excluded, rules: { eligibility: E, tiers: mode === 'subscribers' ? tiers.subscribers : tiers.rankShare } };
mkdirSync(new URL('data/', import.meta.url), { recursive: true });
writeFileSync(new URL(`data/${themeId}.json`, import.meta.url), JSON.stringify({ meta, rows: pool }));
console.log(JSON.stringify({ mode, total: pool.length, tierCounts, excluded }, null, 1));
