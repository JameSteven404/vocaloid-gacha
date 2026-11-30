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
if (existsSync(envFile)) for (const name of ['YT_API_KEY', 'HOLODEX_API_KEY']) {
  const m = readFileSync(envFile, 'utf8').match(new RegExp(String.raw`^\s*${name}\s*=\s*["']?([^"'\s]+)["']?`, 'm')); // quotes optional
  if (m && !process.env[name]) process.env[name] = m[1];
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

// ── Community recognition (Wikidata, free): how many Wikipedia/Wikimedia language editions cover a creator.
// theme.community = { boostAt, goatAt, goatMax }: >= boostAt languages lifts a card one tier (up to LR);
// the most recognised creators with >= goatAt languages (at most goatMax) become GOAT (tier 6). Fully data-driven.
const TIERS_ALL = [...TIERS, 'GOAT'];
async function sparql(q) {
  for (let tries = 0; ; tries++) {
    const r = await fetch('https://query.wikidata.org/sparql?query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json', 'User-Agent': 'gacha-builder/1.0' } });
    if (r.ok) return (await r.json()).results.bindings;
    if (tries >= 2) throw new Error('Wikidata ' + r.status);
    await new Promise(res => setTimeout(res, 3000 * (tries + 1)));
  }
}
const chOf = r => r[4]?.match(/channel\/(UC[\w-]{22})/)?.[1];
// ch -> language count (number); details in sitelinks.info[ch] = { item, person } where person means a human,
// a group of people, or a fictional/VTuber persona (not a company, server or brand), used for GOAT eligibility.
async function sitelinks(ids) {
  const out = {};
  sitelinks.info ||= {};
  ids = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < ids.length; i += 150) {
    const b = await sparql(`SELECT ?ch (SAMPLE(?i) AS ?item) (MAX(?n) AS ?m) (MAX(?p) AS ?person) WHERE { VALUES ?ch { ${ids.slice(i, i + 150).map(x => `"${x}"`).join(' ')} }
      ?i wdt:P2397 ?ch ; wikibase:sitelinks ?n .
      BIND(EXISTS { ?i wdt:P31 ?t . VALUES ?t { wd:Q5 wd:Q16334295 wd:Q215380 wd:Q15632617 wd:Q95074 wd:Q55155641 wd:Q4271324 wd:Q15773347 } } AS ?p) } GROUP BY ?ch`);
    for (const x of b) { out[x.ch.value] = Number(x.m.value); sitelinks.info[x.ch.value] = { item: x.item.value, person: x.person?.value === 'true' }; }
  }
  return out;
}
// Row extras written here: r[10] = language count, r[11] = GOAT tribute { desc: {vi,en,ja}, born, died, label }.
async function community(rows) {
  const C = theme.community;
  if (!C) return null;
  let boosted = 0, goats;
  for (const r of rows) r[11] = null; // re-runs must not keep an old GOAT tribute
  const lift = (r, yes) => { const base = r[6] != null ? tierBySubs(r[6]) : Math.min(r[8], 5); r[8] = Math.min(5, base + (yes ? 1 : 0)); if (r[8] > base) boosted++; };
  if (C.metric === 'vocadb') {
    // Vocaloid fans' own measure: rank by VocaDB followers and by total song rating, averaged.
    const rank = {};
    for (const sort of ['FollowerCount', 'SongRating']) {
      for (let start = 0; start < 300; start += 100) {
        const { items } = await getJSON(`https://vocadb.net/api/artists?artistTypes=Producer&sort=${sort}&start=${start}&maxResults=100`);
        items.forEach((a, k) => { (rank[a.id] ||= {})[sort] = start + k + 1; });
      }
    }
    const score = r => { const x = rank[r[0]]; return x ? ((x.FollowerCount || 400) + (x.SongRating || 400)) / 2 : 9999; };
    for (const r of rows) { r[10] = Math.round(score(r) * 10) / 10; lift(r, r[10] <= C.boostTop); }
    goats = rows.filter(r => r[10] < 9999).sort((a, b) => a[10] - b[10]).slice(0, C.goatMax);
  } else {
    const sl = await sitelinks(rows.map(chOf));
    for (const r of rows) { r[10] = sl[chOf(r)] || 0; lift(r, r[10] >= C.boostAt); }
    // GOAT: people only (not servers/brands), one card per person (their biggest channel).
    const seen = new Set();
    goats = rows.filter(r => r[10] >= C.goatAt && sitelinks.info[chOf(r)]?.person)
      .sort((a, b) => b[10] - a[10] || (b[6] || 0) - (a[6] || 0))
      .filter(r => { const it = sitelinks.info[chOf(r)].item; if (seen.has(it)) return false; seen.add(it); return true; })
      .slice(0, C.goatMax);
  }
  if (goats.length) {
    const b = await sparql(`SELECT ?ch ?lab ?dvi ?den ?dja ?born ?died WHERE { VALUES ?ch { ${goats.map(r => `"${chOf(r)}"`).join(' ')} } ?i wdt:P2397 ?ch .
      OPTIONAL { ?i rdfs:label ?lab FILTER(LANG(?lab) = "en") } OPTIONAL { ?i schema:description ?dvi FILTER(LANG(?dvi) = "vi") }
      OPTIONAL { ?i schema:description ?den FILTER(LANG(?den) = "en") } OPTIONAL { ?i schema:description ?dja FILTER(LANG(?dja) = "ja") }
      OPTIONAL { ?i wdt:P569 ?born } OPTIONAL { ?i wdt:P570 ?died } }`);
    for (const r of goats) {
      const x = b.find(y => y.ch.value === chOf(r)) || {};
      r[8] = 6;
      r[11] = { label: x.lab?.value || r[1], desc: { vi: x.dvi?.value || '', en: x.den?.value || '', ja: x.dja?.value || '' },
        born: x.born?.value?.slice(0, 4) || null, died: x.died?.value?.slice(0, 4) || null };
    }
  }
  rows.sort((a, b) => b[8] - a[8] || (b[6] || 0) - (a[6] || 0));
  return { metric: C.metric || 'wikipedia', boostAt: C.boostAt, boostTop: C.boostTop, goatAt: C.goatAt, goatMax: C.goatMax, boosted, goats: goats.map(r => `${r[1]} (${r[10]})`) };
}

// --community: apply community recognition to the existing data file (no YouTube quota; used for packs
// that are expensive to rebuild).
if (process.argv.includes('--community')) {
  const file = new URL(`data/${themeId}.json`, import.meta.url);
  const data = JSON.parse(readFileSync(file));
  data.meta.community = await community(data.rows);
  data.meta.tierCounts = Object.fromEntries(TIERS_ALL.map((t, i) => [t, data.rows.filter(r => r[8] === i).length]));
  writeFileSync(file, JSON.stringify(data));
  console.log(JSON.stringify({ tierCounts: data.meta.tierCounts, community: data.meta.community }, null, 1));
  process.exit(0);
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
  let units = 0, quotaOut = false;
  // When the daily quota runs out we stop calling the API but keep going with what is cached; channels that could
  // not be checked are counted as "pending" (not rejected) and are picked up by the next day's run.
  async function yt(path, params, cost = 1) {
    const qs = new URLSearchParams(params).toString();
    const file = new URL(`cache/${createHash('sha1').update(path + '?' + qs).digest('hex')}.json`, import.meta.url);
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    if (quotaOut) return { quotaOut: true, items: [] };
    let res;
    for (let tries = 0; tries < 3; tries++) {
      res = await fetch(`https://www.googleapis.com/youtube/v3/${path}?${qs}&key=${KEY}`);
      if (res.ok || res.status === 404 || res.status === 400) break;
      if (res.status === 403) {
        const body = await res.text();
        if (/quota/i.test(body)) { quotaOut = true; console.log('\n⚠ daily quota used up; continuing with cached data only'); return { quotaOut: true, items: [] }; }
        throw new Error(`YouTube 403 (key or permission): ${body.slice(0, 300)}`);
      }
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
      const persona = b.persona?.value === 'true' || !!source.wikidataTrustOccupation; // e.g. "Minecraft YouTuber" is itself the topic
      if (!persona) people++;
      cands.set(b.ch.value, { wikidata: persona, label: b.label?.value || '' });
    }
    console.log(`wikidata people/organisations needing the keyword check: ${people}`);
    console.log(`wikidata: ${cands.size}`);
  }
  // a2) Holodex, the largest VTuber database (free key in .env as HOLODEX_API_KEY). Costs no YouTube quota.
  if (source.holodex) {
    const HK = process.env.HOLODEX_API_KEY;
    if (!HK) console.log('holodex: skipped (no HOLODEX_API_KEY in .env)');
    else {
      let n = 0;
      for (let offset = 0; offset < 50000; offset += 50) {
        const r = await fetch(`https://holodex.net/api/v2/channels?type=vtuber&limit=50&offset=${offset}`, { headers: { 'X-APIKEY': HK } });
        if (!r.ok) { console.log('holodex: stopped at', offset, r.status); break; }
        const list = await r.json();
        for (const ch of list) if (/^UC[\w-]{22}$/.test(ch.id) && !cands.has(ch.id)) { cands.set(ch.id, { wikidata: true, label: ch.name !== ch.english_name ? ch.name : '' }); n++; }
        if (list.length < 50) break;
        await new Promise(res => setTimeout(res, 250));
      }
      console.log(`holodex: ${n} new`);
    }
  }
  // b) YouTube channel search in several languages (100 units per page).
  for (const q of source.search?.queries || []) {
    let token = '';
    for (let p = 0; p < (source.search.pages || 1); p++) {
      const r = await yt('search', { part: 'snippet', type: 'channel', q, maxResults: 50, ...(token ? { pageToken: token } : {}) }, 100);
      for (const it of r.items || []) { const id = it.snippet?.channelId || it.id?.channelId; if (id && !cands.has(id)) cands.set(id, { wikidata: false, label: '' }); }
      token = r.nextPageToken;
      if (r.quotaOut) break;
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
  const info = {};
  async function fetchChannels(list) {
    for (let i = 0; i < list.length; i += 50) {
      const r = await yt('channels', { part: 'snippet,statistics,contentDetails,brandingSettings,status', id: list.slice(i, i + 50).join(','), maxResults: 50 });
      if (r.quotaOut) list.slice(i, i + 50).forEach(id => { info[id] = 'pending'; });
      for (const c of r.items || []) info[c.id] = c;
    }
  }
  const kw = (E.keywords || []).map(k => k.toLowerCase());
  const namePat = E.excludeNamePatterns?.length ? new RegExp(E.excludeNamePatterns.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i') : null;
  function channelCheck(id) {
    const c = info[id];
    if (c === 'pending') return 'pending';
    if (!c) return 'channelNotFound';
    if ((E.excludeChannelIds || []).includes(id)) return 'excludedByHand';
    if (E.excludeMadeForKids && c.status?.madeForKids) return 'madeForKids';
    if (namePat && namePat.test(c.snippet.title)) return 'agencyOrClips';
    if (E.excludeHiddenSubscribers && c.statistics.hiddenSubscriberCount) return 'hiddenSubscribers';
    if (Number(c.statistics.subscriberCount) < E.minSubscribers) return 'belowMinSubscribers';
    if (Number(c.statistics.videoCount) < E.minVideos) return 'tooFewVideos';
    if (kw.length && !cands.get(id).wikidata) {
      const text = [c.snippet.title, c.snippet.description, c.brandingSettings?.channel?.keywords].join(' ').toLowerCase();
      if (!kw.some(k => text.includes(k))) return 'offTopic';
    }
    return null;
  }
  const pre = [];
  function admit(list) {
    const added = [];
    for (const id of list) { const why = channelCheck(id); if (why) drop(why); else { pre.push(info[id]); added.push(info[id]); } }
    return added;
  }
  const ids = [...cands.keys()];
  await fetchChannels(ids);
  let added = admit(ids);
  console.log(`after channel checks: ${pre.length}`);

  // 2b. Snowball: creators feature related channels (SMP partners, group members) on their channel page.
  // One channelSections call per channel (1 unit) instead of a search page (100 units).
  for (let round = 1; round <= (source.snowball || 0); round++) {
    const found = new Set();
    await eachLimited(added, async c => {
      const r = await yt('channelSections', { part: 'snippet,contentDetails', channelId: c.id });
      for (const s of r.items || []) for (const id of s.contentDetails?.channels || []) if (!cands.has(id)) found.add(id);
    }, `snowball round ${round}: channels read`);
    const fresh = [...found];
    fresh.forEach(id => cands.set(id, { wikidata: false, label: '' }));
    await fetchChannels(fresh);
    added = admit(fresh);
    console.log(`snowball round ${round}: ${fresh.length} new channels found, ${added.length} pass the channel checks (total ${pre.length})`);
    if (!added.length) break;
  }

  // 3. Recent uploads: still active, share of on-topic videos, featured = most viewed of those.
  //    uploadsVia "rss": YouTube's public channel feed (latest 15 videos with view counts), free and outside the API
  //    quota; falls back to the API (2 units: latest 50) when a feed can't be read.
  const terms = (E.contentShare?.terms || []).map(t => t.toLowerCase());
  const today = new Date().toISOString().slice(0, 10);
  const unxml = s => s.replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'");
  async function viaRss(channelId) {
    const file = new URL(`cache/rss-${channelId}-${today}.json`, import.meta.url); // one fetch per channel per day
    if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8'));
    const res = await fetch(`https://www.youtube.com/feeds/videos.xml?channel_id=${channelId}`, { headers: { 'User-Agent': 'gacha-builder/1.0' } });
    if (!res.ok) return null;
    const xml = await res.text();
    const vids = [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].map(([, e]) => ({
      id: e.match(/<yt:videoId>([^<]+)/)?.[1],
      title: unxml(e.match(/<title>([^<]*)/)?.[1] || ''),
      text: unxml((e.match(/<title>([^<]*)/)?.[1] || '') + ' ' + (e.match(/<media:description>([\s\S]*?)<\/media:description>/)?.[1] || '')),
      published: e.match(/<published>([^<]+)/)?.[1] || '',
      views: Number(e.match(/<media:statistics views="(\d+)"/)?.[1] || 0),
    })).filter(v => v.id).map(v => ({ ...v, thumb: `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg` }));
    writeFileSync(file, JSON.stringify(vids));
    return vids;
  }
  async function viaApi(c) {
    const up = c.contentDetails?.relatedPlaylists?.uploads;
    const pl = up ? await yt('playlistItems', { part: 'contentDetails', playlistId: up, maxResults: 50 }) : { items: [] };
    if (pl.quotaOut) return 'pending';
    const ids50 = (pl.items || []).map(x => x.contentDetails.videoId);
    if (!ids50.length) return [];
    const vr = await yt('videos', { part: 'snippet,statistics', id: ids50.join(','), maxResults: 50 });
    if (vr.quotaOut) return 'pending';
    return (vr.items || []).map(x => ({ id: x.id, title: x.snippet.title, text: x.snippet.title + ' ' + (x.snippet.tags || []).join(' '),
      published: x.snippet.publishedAt, views: Number(x.statistics.viewCount || 0), thumb: (x.snippet.thumbnails?.medium || x.snippet.thumbnails?.default || {}).url || '' }));
  }
  // Legends (widely recognised on Wikipedia) keep their place even when they no longer upload.
  const preSl = theme.community ? await sitelinks(pre.map(c => c.id)) : {};
  const isLegend = id => theme.community && (preSl[id] || 0) >= theme.community.goatAt;
  let rssUsed = 0;
  const checked = await eachLimited(pre, async c => {
    let v = source.uploadsVia === 'rss' ? await viaRss(c.id).catch(() => null) : null;
    if (v) rssUsed++; else v = await viaApi(c);
    if (v === 'pending') return { c, reason: 'pending' };
    v = v.sort((a, b) => new Date(b.published) - new Date(a.published));
    if (!v.length) return { c, reason: 'noUploads' };
    if (E.activeWithinDays && !isLegend(c.id) && Date.now() - new Date(v[0].published) > E.activeWithinDays * 864e5) return { c, reason: 'inactive' };
    if (terms.length && !(source.wikidataTrustOccupation && cands.get(c.id).wikidata)) {
      const sample = v.slice(0, E.contentShare.sample || 30);
      const hit = sample.filter(x => terms.some(k => x.text.toLowerCase().includes(k))).length;
      // Second path: the channel calls itself a Minecraft channel and still makes some (Shorts rarely say "Minecraft").
      const self = [c.snippet.title, c.snippet.description, c.brandingSettings?.channel?.keywords].join(' ').toLowerCase();
      const selfOk = E.contentShare.minIfSelfDescribed != null && terms.some(k => self.includes(k)) && hit / sample.length >= E.contentShare.minIfSelfDescribed;
      if (hit / sample.length < E.contentShare.min && !selfOk) return { c, reason: 'offTopic' };
    }
    const top = v.reduce((a, b) => (b.views > a.views ? b : a));
    return { c, featured: [[top.title, '', `https://youtu.be/${top.id}`, top.thumb, top.published.slice(0, 4), top.views]] };
  }, 'uploads checked');
  if (source.uploadsVia === 'rss') console.log(`uploads read from RSS: ${rssUsed}/${pre.length}`);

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
  for (const r of rowsY) console.assert(r[6] >= E.minSubscribers && tierBySubs(r[6]) === r[8], 'subscriber rule broken', r[1]);
  if (rowsY.length < 50) throw new Error(`only ${rowsY.length} cards; rules too strict or sources broken`);
  const comm = await community(rowsY);
  const tierCounts = Object.fromEntries(TIERS_ALL.map((t, i) => [t, rowsY.filter(r => r[8] === i).length]));
  const meta = { theme: themeId, builtAt: new Date().toISOString(), mode: 'subscribers', source: 'youtube', candidates: cands.size,
    total: rowsY.length, tierCounts, excluded, community: comm, rules: { eligibility: E, tiers: tiers.subscribers } };
  mkdirSync(new URL('data/', import.meta.url), { recursive: true });
  writeFileSync(new URL(`data/${themeId}.json`, import.meta.url), JSON.stringify({ meta, rows: rowsY }));
  console.log(JSON.stringify({ total: rowsY.length, tierCounts, excluded, quotaUnitsUsed: units }, null, 1));
  console.log('community:', JSON.stringify(comm));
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

// Self-check: every tier rule holds for the output (before the community step adjusts tiers).
for (let k = 1; k < pool.length; k++) console.assert(pool[k][8] <= pool[k - 1][8], 'tiers must not increase down the ranking');
if (mode === 'subscribers') for (const r of pool) console.assert(tierBySubs(r[6]) === r[8] && r[6] >= E.minSubscribers, 'subscriber rule broken', r[1]);
if (pool.length < 100) throw new Error(`only ${pool.length} cards, rules too strict or source broken`);
const comm = await community(pool);
const tierCounts = Object.fromEntries(TIERS_ALL.map((t, i) => [t, pool.filter(r => r[8] === i).length]));

const meta = { theme: themeId, builtAt: new Date().toISOString(), mode, scanned: source.scan, candidates: rows.length,
  total: pool.length, tierCounts, excluded, community: comm, rules: { eligibility: E, tiers: mode === 'subscribers' ? tiers.subscribers : tiers.rankShare } };
mkdirSync(new URL('data/', import.meta.url), { recursive: true });
writeFileSync(new URL(`data/${themeId}.json`, import.meta.url), JSON.stringify({ meta, rows: pool }));
console.log(JSON.stringify({ mode, total: pool.length, tierCounts, excluded }, null, 1));
