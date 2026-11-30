// ── Packs: themes/<id>.json holds a pack's rules, data/<id>.json its built pool (node build.mjs <id>).
// All packs share one save (points, achievements, owned cards keyed by channel/artist id).
const PACK_IDS = ['vocaloid', 'vtuber', 'minecraft'];
const SITE = { title: 'Vocaloid P Gacha', logo: 'Vocaloid P <b>Gacha</b>' };
const START_PACK = (new URLSearchParams(location.search).get('t') || '').replace(/[^\w-]/g, '');
let THEME = { id: 'vocaloid', title: 'Gacha', short: '', kind: { en: 'channel' } }, META = null;
const PACKS = {}; // id -> { theme, meta?, rows?, tier?, byTier?, missing? }
const SAVE_KEY = 'gacha-vocaloid-v1'; // kept from the single-pack version so existing progress carries over

// ── Tiers (index 0..5 = N..LR, odds in RATE). Index 6 = GOAT: the community's legends, chosen by data at build
// time; when a pull lands on LR, it is a GOAT card GOAT_SHARE of the time (if the pack has one).
const TIERS = ['N', 'R', 'SR', 'SSR', 'UR', 'LR'];
const TIER_NAMES = [...TIERS, 'GOAT'];
const GOAT_SHARE = 0.05;
// Base odds rise step by step from LR down; N takes the rest. Pity on top:
// LR +LR_STEP per pull without LR (guaranteed at pull LR_HARD), SSR+ guaranteed on the SSR_PITY-th pull without one.
const RATE = [75.24, 18, 5, 1.5, 0.25, 0.01];
const LR_STEP = 0.00005, LR_HARD = 3000, SSR_PITY = 60;
const PT = [2, 4, 10, 20, 50, 150, 500];
const CHARGE = [450, 600, 1000, 1600, 2400, 3200, 3600], PROMO = [0, 0, 1, 2, 3, 4, 5], FREEZE = [0, 0, 0, 180, 260, 360, 520];
const SLAM = [0, 0, 260, 320, 380, 460, 600], LOCK = [0, 0, 500, 800, 1200, 1600, 2600];
const SHAKE = [[0, 2, 140], [0, 4, 180], [3, 6, 240], [7, 9, 320], [11, 13, 420], [16, 18, 520], [10, 12, 700]];
const WOBBLE = [0, 0, 240, 360, 520, 620, 900], CONFETTI = [0, 0, 0, 60, 110, 160, 140];
const GLOW = ['#ffffff', '#4da3ff', '#b56bff', '#ffc531', '#ff2d4a', '#ff7ab8', '#ffd76a'];
const CONF_COLORS = [[], [], [], ['#ffcf40', '#fff1b8', '#e0b23a'], ['#ff2d4a', '#ff8fa3', '#ffcf40'], ['#ff8fbf', '#ffe27a', '#8ff0c2', '#8fc6ff', '#c9a2ff'], ['#ffd76a', '#fff1c2', '#c99a2e', '#ffffff']];
const REWARD = { S: 10, M: 30, L: 100, XL: 300, LEG: 1000 };
console.assert(Math.abs(RATE.reduce((a, b) => a + b, 0) - 100) < 1e-9, 'rates must sum to 100');

// Reduced motion only drops screen shake and strobe flash; the reveal itself is the game, so timing stays the same.
const RM = matchMedia('(prefers-reduced-motion: reduce)').matches, SPEED = 1;
// Weak device (<= 4 GB RAM or <= 4 cores): lighter mode with fewer particles and no ambient motion.
const LITE = (navigator.deviceMemory > 0 && navigator.deviceMemory <= 4) || (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4);
if (LITE) document.documentElement.classList.add('lite');
const PMUL = LITE ? 0.5 : 1;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const vib = p => { try { navigator.vibrate?.(p); } catch {} };
const fmt = n => new Intl.NumberFormat(LANG, { notation: 'compact', maximumFractionDigits: 1 }).format(n);
const dayStr = d => `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;

// ── Data
let ROWS = [], TIER = [], BY_TIER = [[], [], [], [], [], [], []], INDEX = {};
const ID = i => ROWS[i][0];

// Human-readable rule for a tier, from the build metadata (rank range or subscriber range).
function tierRule(tier) {
  if (!META) return '';
  if (tier === 6) {
    const c = META.community || {};
    return c.metric === 'vocadb' ? t('goatRuleVocadb', { n: c.goatMax }) : t('goatRuleWiki', { n: c.goatAt, max: c.goatMax });
  }
  if (META.mode === 'subscribers') {
    const th = META.rules.tiers, lo = th[TIERS[tier]], hi = th[TIERS[tier + 1]];
    // Full numbers here: compact Vietnamese "10 N" (nghìn) reads like tier N.
    const full = n => n.toLocaleString(LANG);
    return hi ? t('tierSubsRange', { a: full(lo), b: full(hi) }) : t('tierSubsMin', { a: full(lo) });
  }
  const first = TIER.indexOf(tier) + 1, lastI = TIER.lastIndexOf(tier) + 1;
  return t('tierRankRange', { a: first, b: lastI });
}

function openRules() {
  if (!META) return;
  const E = META.rules.eligibility, subsMode = META.mode === 'subscribers', ytPack = META.source === 'youtube';
  const pend = subsMode ? '' : ` <em>${esc(t('el.pending'))}</em>`;
  const items = (ytPack ? [
    t(THEME.source?.wikidataClass ? 'el.ytSourceWd' : 'el.ytSource', { n: THEME.source?.search?.queries?.length || 0 }),
    E.contentShare ? t('el.share', { p: Math.round(E.contentShare.min * 100), n: E.contentShare.sample, kind: t(THEME.kind) }) : t('el.vtuber'),
    E.excludeMadeForKids && t('el.noKids'),
    E.excludeNamePatterns?.length && t('el.noAgency'),
    E.dedupeByChannel && t('el.dedupe'),
    E.activeWithinDays && t('el.active', { n: Math.round(E.activeWithinDays / 30) }),
    t('el.featuredVideo', { n: THEME.source?.uploadsVia === 'rss' ? 15 : 50 }),
  ] : [
    t('el.source', { n: META.scanned.toLocaleString(LANG) }),
    E.excludeDraft && t('el.draft'),
    E.requireYoutube && t('el.youtube'),
    E.dedupeByChannel && t('el.dedupe'),
    E.minSynthSongs && t('el.synth', { n: E.minSynthSongs }),
  ]).filter(Boolean).map(s => `<li>${esc(s)}</li>`).join('') +
    `<li class="${subsMode ? '' : 'off'}">${esc(t('el.subs', { n: E.minSubscribers.toLocaleString(LANG) }))}${pend}</li>` +
    `<li class="${subsMode ? '' : 'off'}">${esc(t('el.videos', { n: E.minVideos }))}${pend}</li>`;
  const ex = Object.entries(META.excluded).map(([k, v]) => `<li>${esc(t('ex.' + k))}: <b>${v.toLocaleString(LANG)}</b></li>`).join('');
  $('viewer').innerHTML = `<div class="viewer-in rules" role="dialog" aria-modal="true" aria-labelledby="rules-h">
    <h2 id="rules-h">${esc(t('rules'))} · ${esc(THEME.short)}</h2>
    <h3>${esc(t('rulesIn'))}</h3><ul>${items}</ul>
    <h3>${esc(t('rulesTier'))}</h3><p class="muted">${esc(t(subsMode ? 'modeSubs' : 'modeRank'))}</p>
    <table><tbody>${[6, 5, 4, 3, 2, 1, 0].filter(tier => BY_TIER[tier].length).map(tier => `<tr class="t${tier}"><td><span class="mb">${TIER_NAMES[tier]}</span></td>
      <td>${esc(tierRule(tier))}</td><td>${BY_TIER[tier].length.toLocaleString(LANG)} ${esc(t('unit'))}</td><td>${tier === 6 ? t('goatRate', { p: GOAT_SHARE * 100 }) : RATE[tier] + '%'}</td><td>+${PT[tier]}pt</td></tr>`).join('')}</tbody></table>
    ${META.community ? `<p class="muted">${esc(t(META.community.metric === 'vocadb' ? 'boostVocadb' : 'boostWiki', { n: META.community.boostTop || META.community.boostAt }))}</p>` : ''}
    <p class="muted">${esc(t('rulesPick'))}</p>
    <h3>${esc(t('rulesPity'))}</h3><ul><li>${esc(t('pitySSR', { n: SSR_PITY }))}</li><li>${esc(t('pityLR', { base: fmtRate(RATE[5]), step: fmtRate(LR_STEP), k1000: fmtRate(RATE[5] + LR_STEP * 1000), hard: LR_HARD.toLocaleString(LANG) }))}</li><li>${esc(t('pityNow', { lr: fmtRate(rates()[5]), k: (S.st.sinceLR || 0).toLocaleString(LANG), n: SSR_PITY - (S.st.dry || 0) % SSR_PITY }))}</li></ul>
    <h3>${esc(t('rulesOut'))}</h3><ul>${ex}</ul>
    <p class="muted">${esc(t('builtAt', { d: new Date(META.builtAt).toLocaleDateString(LANG), n: META.total.toLocaleString(LANG) }))}</p>
    <button class="pill" data-close>${esc(t('close'))}</button></div>`;
  $('viewer').hidden = false;
  Sound.play('tap');
}

// ── Save
const blank = () => ({ pt: 0, pulls: 0, owned: {}, ten: false, ach: {}, fav: [], best: 0, packs: ['vocaloid'], pack: 'vocaloid',
  st: { nRun: 0, dry: 0, hiRun: 0, prevTier: -1, prevId: -1, lastDay: '', days: 0, views: 0, skips: 0, newPulls: 0, shares: 0 } });
let S = blank();
try { const s = JSON.parse(localStorage.getItem(SAVE_KEY)); if (s) S = { ...blank(), ...s, st: { ...blank().st, ...s.st } }; } catch {}
const save = () => { try { localStorage.setItem(SAVE_KEY, JSON.stringify(S)); } catch {} };
let FX = 0;
try { FX = Number(localStorage.getItem('gacha-fx')) || 0; } catch {}

const haveCount = () => ROWS.reduce((a, r) => a + (S.owned[r[0]] ? 1 : 0), 0); // in the current pack
const haveTotal = () => PACK_IDS.reduce((a, id) => a + (PACKS[id]?.rows || []).reduce((b, r) => b + (S.owned[r[0]] ? 1 : 0), 0), 0);
const ownsAll = t => BY_TIER[t].every(i => S.owned[ID(i)]);

// ── Achievements. test(ctx): ctx.cards = cards from this action, ctx.ten = was a 10-pull.
const L3 = (vi, en, ja) => ({ vi, en, ja });
const ACH = [
  ...[[10, 'S', L3('Bước đầu tiên', 'First steps', 'はじめの一歩')], [100, 'M', L3('Khách quen', 'Regular', '常連')],
    [500, 'L', L3('Lún sâu', 'Down the rabbit hole', '沼の入口')], [1000, 'L', L3('Cư dân hố', 'Swamp dweller', '沼の住人')],
    [5000, 'XL', L3('Nghiện rồi', 'Hooked', '中毒')]].map(([n, r, name]) => ({ id: 'pulls' + n, r, name,
    desc: L3(`Rút tổng ${n} lần`, `Pull ${n} times in total`, `合計 ${n} 回引く`), test: () => S.pulls >= n })),
  ...[[10, 'S', L3('Nhà sưu tầm tập sự', 'Apprentice collector', '見習いコレクター')], [50, 'M', L3('Kho thẻ', 'Card binder', 'カードホルダー')],
    [100, 'M', L3('Trăm người', 'A hundred strong', '百人力')], [500, 'L', L3('Mạng lưới khủng', 'Networker', '人脈おばけ')],
    [1000, 'XL', L3('Biết quá nhiều', 'Knows too many', '知りすぎた人')]].map(([n, r, name]) => ({ id: 'have' + n, r, name,
    desc: L3(`Sưu tầm ${n} kênh`, `Collect ${n} channels`, `${n} 人集める`), test: () => haveTotal() >= n })),
  { id: 'haveAll', r: 'LEG', name: L3('Toàn tập', 'Full set', '全員集合'), desc: L3('Sưu tầm đủ mọi kênh của một pack', 'Complete every channel in a pack', '1つのパックをコンプする'), test: () => ROWS.length > 0 && haveCount() === ROWS.length },
  { id: 'packs', r: 'M', name: L3('Nhà thám hiểm', 'Explorer', '開拓者'), desc: L3('Mở khoá mọi pack', 'Unlock every pack', '全パックを解放'), test: () => PACK_IDS.every(id => S.packs.includes(id) || PACKS[id]?.missing) },
  ...[[2, 'S', L3('Lấp lánh', 'Sparkly', 'キラキラ')], [3, 'M', L3('Cú sốc vàng', 'Golden shock', '金の衝撃')],
    [4, 'L', L3('Cú sốc đỏ', 'Crimson shock', '紅の衝撃')], [5, 'XL', L3('Gặp huyền thoại', 'Legend encounter', '伝説との遭遇')]].map(([tier, r, name]) => ({
    id: 'first' + TIERS[tier], r, name, desc: L3(`Lần đầu rút được ${TIERS[tier]}`, `Pull your first ${TIERS[tier]}`, `初めて ${TIERS[tier]} を引く`),
    test: c => (c.cards || []).some(x => x.tier === tier) })),
  { id: 'firstGOAT', r: 'LEG', name: L3('Diện kiến huyền thoại', 'Meet a legend', '伝説に会う'), desc: L3('Rút được một thẻ GOAT', 'Pull a GOAT card', 'GOAT カードを引く'), test: c => (c.cards || []).some(x => x.tier === 6) },
  { id: 'allUR', r: 'XL', name: L3('Đủ bộ UR', 'All UR', 'UR コンプ'), desc: L3('Có đủ mọi thẻ UR', 'Own every UR', 'UR を全員集める'), test: () => ownsAll(4) },
  { id: 'allLR', r: 'XL', name: L3('Đủ bộ LR', 'All LR', 'LR コンプ'), desc: L3('Có đủ mọi thẻ LR', 'Own every LR', 'LR を全員集める'), test: () => ownsAll(5) },
  { id: 'nRun', r: 'M', name: L3('Radar xui xẻo', 'Bad luck radar', '物欲センサー'), desc: L3('Ra N 10 lần liên tiếp', '10 N cards in a row', 'N が 10 回連続'), test: () => S.st.nRun >= 10 },
  { id: 'dry', r: 'L', name: L3('Địa ngục', 'Hell', '地獄'), desc: L3(`Kích hoạt bảo hiểm SSR (${SSR_PITY} lượt chưa ra SSR+)`, `Trigger the SSR pity (${SSR_PITY} pulls without SSR+)`, `SSR 天井に到達（${SSR_PITY} 回 SSR 以上なし）`), test: () => (S.st.pitySSR || 0) >= 1 },
  { id: 'pityLR', r: 'XL', hidden: true, name: L3('Kiên trì', 'Persistence', '執念'), desc: L3(`Nhận LR nhờ bảo hiểm (${LR_HARD} lượt)`, `Get an LR from the ${LR_HARD}-pull pity`, `${LR_HARD} 回の天井で LR`), test: () => (S.st.pityLR || 0) >= 1 },
  { id: 'upset', r: 'L', name: L3('Lội ngược dòng', 'Upset', '下剋上'), desc: L3('Ra N rồi lần sau ra UR trở lên', 'An N followed by UR+', 'N の次に UR 以上'), test: () => S.st.upset },
  { id: 'fever', r: 'L', name: L3('Fever', 'Fever mode', 'フィーバー'), desc: L3('SSR trở lên 3 lần liên tiếp', 'SSR+ three times in a row', 'SSR 以上が 3 連続'), test: () => S.st.hiRun >= 3 },
  { id: 'deja', r: 'XL', hidden: true, name: L3('Déjà vu', 'Déjà vu', 'デジャヴ'), desc: L3('Cùng một kênh 2 lần liền', 'Same channel twice in a row', '同じ人が 2 回連続'), test: () => S.st.deja },
  { id: 'copy3', r: 'S', name: L3('Lại là bạn', 'You again', 'また会ったね'), desc: L3('Có 3 bản của một kênh', 'Own 3 copies of one channel', '同じ人を 3 枚'), test: () => Object.values(S.owned).some(n => n >= 3) },
  { id: 'copy10', r: 'L', name: L3('Fan cứng', 'Superfan', 'ガチ勢'), desc: L3('Có 10 bản của một kênh', 'Own 10 copies of one channel', '同じ人を 10 枚'), test: () => Object.values(S.owned).some(n => n >= 10) },
  { id: 'tenAllN', r: 'L', name: L3('Ngày thường', 'Business as usual', '平常運転'), desc: L3('Rút 10 ra toàn N', 'A 10-pull of all N', '10連が全部 N'), test: c => c.ten && c.cards.every(x => x.tier === 0) },
  { id: 'tenStraight', r: 'L', name: L3('Sảnh', 'Straight', 'ストレート'), desc: L3('Rút 10 có đủ N, R, SR, SSR, UR', 'N, R, SR, SSR and UR in one 10-pull', '10連で N〜UR が揃う'), test: c => c.ten && [0, 1, 2, 3, 4].every(t => c.cards.some(x => x.tier === t)) },
  { id: 'tenGod', r: 'L', name: L3('Rút thần thánh', 'God pull', '神引き'), desc: L3('Rút 10 ra 4 thẻ SSR trở lên', '4 SSR+ in one 10-pull', '10連で SSR 以上が 4 枚'), test: c => c.ten && c.cards.filter(x => x.tier >= 3).length >= 4 },
  { id: 'tenOld', r: 'M', name: L3('Toàn hàng cũ', 'All repeats', '全部持ってた'), desc: L3('Rút 10 mà không có thẻ mới nào', 'A 10-pull with no new cards', '10連で新顔なし'), test: c => c.ten && c.cards.every(x => !x.isNew) },
  { id: 'tenTwin', r: 'L', name: L3('Phân thân', 'Doppelgänger', 'ドッペルゲンガー'), desc: L3('Một kênh ra 2 lần trong cùng lượt rút 10', 'Same channel twice in one 10-pull', '10連で同じ人が 2 回'), test: c => c.ten && new Set(c.cards.map(x => x.idx)).size < c.cards.length },
  { id: 'streak3', r: 'S', name: L3('Ba ngày', '3-day streak', '三日坊主卒業'), desc: L3('Rút 3 ngày liên tiếp', 'Pull 3 days in a row', '3 日連続で引く'), test: () => S.st.days >= 3 },
  { id: 'streak7', r: 'M', name: L3('Một tuần', 'Week streak', '一週間'), desc: L3('Rút 7 ngày liên tiếp', 'Pull 7 days in a row', '7 日連続で引く'), test: () => S.st.days >= 7 },
  { id: 'streak30', r: 'L', name: L3('Chuyên cần', 'Month streak', '皆勤賞'), desc: L3('Rút 30 ngày liên tiếp', 'Pull 30 days in a row', '30 日連続で引く'), test: () => S.st.days >= 30 },
  { id: 'night', r: 'M', name: L3('Cú đêm', 'Night owl', '丑三つ時'), desc: L3('Rút lúc 2–3 giờ sáng', 'Pull between 2 and 3 am', '午前 2 時台に引く'), test: c => c.cards && new Date().getHours() === 2 },
  { id: 'zoro', r: 'M', hidden: true, name: L3('Giờ đẹp', 'Lucky time', 'ゾロ目'), desc: L3('Rút lúc 11:11 hoặc 22:22', 'Pull at 11:11 or 22:22', '11:11 か 22:22 に引く'),
    test: c => { const d = new Date(); return c.cards && d.getHours() === d.getMinutes() && [11, 22].includes(d.getHours()); } },
  { id: 'miku39', r: 'M', name: L3('Thank you 39', 'Thank you 39', 'サンキュー'), desc: L3('Đạt đúng lượt rút thứ 39', 'Reach exactly your 39th pull', 'ちょうど 39 回目を引く'), test: c => c.cards && S.pulls - c.cards.length < 39 && S.pulls >= 39 },
  { id: 'mikuDay', r: 'M', hidden: true, name: L3('Ngày của Miku', 'Miku Day', 'ミクの日'), desc: L3('Rút vào ngày 9/3 hoặc 31/8', 'Pull on March 9 or August 31', '3月9日か8月31日に引く'),
    test: c => { const d = new Date(), m = d.getMonth() + 1, day = d.getDate(); return c.cards && ((m === 3 && day === 9) || (m === 8 && day === 31)); } },
  { id: 'rich', r: 'L', name: L3('Đại gia', 'Point hoarder', 'ポイント長者'), desc: L3('Giữ 3000pt', 'Hold 3000pt', '3000pt 貯める'), test: () => S.pt >= 3000 },
  { id: 'p777', r: 'M', hidden: true, name: L3('Jackpot', 'Jackpot', 'スリーセブン'), desc: L3('Số điểm có chứa 777', 'Have a point total containing 777', 'ポイントに 777 が入る'), test: () => String(S.pt).includes('777') },
  { id: 'views', r: 'S', name: L3('Ghé thăm', 'Visitor', '訪問者'), desc: L3('Bấm "Xem kênh" 10 lần', 'Open 10 channels', 'チャンネルを 10 回見る'), test: () => S.st.views >= 10 },
  { id: 'skips', r: 'M', name: L3('Vội vàng', 'In a hurry', 'せっかち'), desc: L3('Bỏ qua hiệu ứng 100 lần', 'Skip the animation 100 times', '演出を 100 回とばす'), test: () => S.st.skips >= 100 },
  { id: 'scout', r: 'M', name: L3('Săn người mới', 'Talent scout', '新顔ハンター'), desc: L3('Dùng "Chắc chắn thẻ mới" 30 lần', 'Use guaranteed-new 30 times', '新顔確定を 30 回'), test: () => S.st.newPulls >= 30 },
  { id: 'share', r: 'S', name: L3('Khoe chút', 'Show-off', '自慢'), desc: L3('Khoe thẻ lần đầu', 'Share a card', 'カードをシェアする'), test: () => S.st.shares >= 1 },
];

let toastQ = [], inStage = false;
function checkAch(ctx = {}) {
  for (const a of ACH) {
    if (S.ach[a.id]) continue;
    let ok = false;
    try { ok = a.test(ctx); } catch {}
    if (!ok) continue;
    S.ach[a.id] = Date.now();
    S.pt += REWARD[a.r];
    toastQ.push(a);
  }
  if (!inStage) flushToasts();
}
function flushToasts() {
  toastQ.splice(0).forEach((a, i) => setTimeout(() => {
    const el = document.createElement('div');
    el.className = 'toast';
    el.innerHTML = `<small>${esc(t('achieved'))}</small><b>${esc(t(a.name))}</b><span>+${REWARD[a.r]}pt</span>`;
    $('toasts').append(el);
    Sound.play('achieve');
    setTimeout(() => el.classList.add('out'), 2200);
    setTimeout(() => el.remove(), 2700);
  }, i * 700));
  renderHeader();
}

// ── Drawing
// Current odds: LR climbs by LR_STEP for every pull since the last LR (N gives up the difference).
function rates() {
  const r = [...RATE];
  r[5] = Math.min(100, RATE[5] + LR_STEP * (S.st.sinceLR || 0));
  r[0] = 100 - r.slice(1).reduce((a, b) => a + b, 0);
  return r;
}
const fmtRate = x => `${+x.toFixed(x < 0.1 ? 4 : 2)}%`;
let lastPity = null; // 'lr' | 'ssr' | null, set by the last draw()
function draw({ min = 0, onlyNew = false, exclude } = {}) {
  const w = rates();
  const forced = (S.st.sinceLR || 0) >= LR_HARD - 1 ? 5 : (S.st.dry || 0) >= SSR_PITY - 1 ? 3 : 0;
  const build = lo => {
    const pool = [];
    for (let tier = lo; tier < 6; tier++) {
      const c = BY_TIER[tier].filter(i => !(onlyNew && S.owned[ID(i)]) && !exclude?.has(i));
      if (c.length) pool.push({ tier, c, w: w[tier] });
    }
    return pool;
  };
  let pool = build(Math.max(min, forced));
  lastPity = forced > min && pool.length ? (forced === 5 ? 'lr' : 'ssr') : null;
  if (!pool.length) pool = build(min); // e.g. every LR already owned on a guaranteed-new pull
  if (!pool.length) return null;
  let x = Math.random() * pool.reduce((a, p) => a + p.w, 0);
  const p = pool.find(p => (x -= p.w) < 0) || pool[pool.length - 1];
  if (p.tier === 5 && BY_TIER[6].length && Math.random() < GOAT_SHARE) {
    const g = BY_TIER[6].filter(i => !(onlyNew && S.owned[ID(i)]) && !exclude?.has(i));
    if (g.length) return g[Math.floor(Math.random() * g.length)];
  }
  return p.c[Math.floor(Math.random() * p.c.length)];
}

function grant(idx) {
  const tier = TIER[idx], id = ID(idx), prev = S.owned[id] || 0, st = S.st;
  S.owned[id] = prev + 1;
  S.pulls++;
  S.pt += PT[tier];
  st.nRun = tier === 0 ? st.nRun + 1 : 0;
  st.dry = tier >= 3 ? 0 : st.dry + 1;
  st.sinceLR = tier >= 5 ? 0 : (st.sinceLR || 0) + 1;
  if (lastPity === 'ssr') st.pitySSR = (st.pitySSR || 0) + 1;
  if (lastPity === 'lr') st.pityLR = (st.pityLR || 0) + 1;
  st.hiRun = tier >= 3 ? st.hiRun + 1 : 0;
  st.upset = st.upset || (st.prevTier === 0 && tier >= 4);
  st.deja = st.deja || st.prevId === id;
  st.prevTier = tier; st.prevId = id;
  const today = new Date(), y = new Date(Date.now() - 864e5);
  if (st.lastDay !== dayStr(today)) { st.days = st.lastDay === dayStr(y) ? st.days + 1 : 1; st.lastDay = dayStr(today); }
  return { idx, tier, isNew: !prev, count: prev + 1, fav: S.fav.includes(id) };
}

// ── Header / main UI
function renderHeader() {
  $('pt').textContent = S.pt.toLocaleString(LANG);
  const goal = S.ten ? 40 : 150;
  const what = t(S.ten ? 'opt.new' : 'opt.ten');
  $('goal-text').textContent = S.pt >= goal ? t('goalReady', { what }) : t(S.ten ? 'goalNew' : 'goalTen', { n: goal - S.pt });
  $('goal-bar').style.width = Math.min(100, S.pt / goal * 100) + '%';
  $('pull10').innerHTML = S.ten ? esc(t('pull10')) : `🔒 ${esc(t('pull10'))} <small>150pt</small>`;
  const have = haveCount();
  $('have').textContent = have; $('total').textContent = ROWS.length;
  $('have-bar').style.width = (have / (ROWS.length || 1) * 100) + '%';
  $('snd').innerHTML = speakerSVG(Sound.on);
  $('snd').setAttribute('aria-label', t(Sound.on ? 'soundOn' : 'soundOff'));
  $('snd').title = t(Sound.on ? 'soundOn' : 'soundOff');
  renderPacks();
  renderRates();
}
function renderRates() {
  const r = rates();
  $('rates').textContent = `${t('rates')} ` + TIERS.map((x, i) => `${x} ${fmtRate(r[i])}`).reverse().join(' / ');
  $('pity').textContent = t('pityLine', { n: SSR_PITY - (S.st.dry || 0) % SSR_PITY, lr: fmtRate(r[5]), k: (S.st.sinceLR || 0).toLocaleString(LANG) });
}

// ── Pack chips (gacha + collection). Locked packs cost points: first tap arms, a deliberate second tap buys.
let armedPack = null;
function renderPacks() {
  const html = PACK_IDS.filter(id => PACKS[id]).map(id => {
    const p = PACKS[id], open = S.packs.includes(id), cost = p.theme.unlockCost || 0;
    const have = p.rows ? p.rows.reduce((a, r) => a + (S.owned[r[0]] ? 1 : 0), 0) : 0;
    const sub = p.missing ? t('packSoon') : open ? `${have}/${p.rows?.length ?? '…'}` : armedPack?.id === id ? t('packArm', { n: cost }) : `🔒 ${cost}pt`;
    return `<button class="pack-chip p-${id}${open ? '' : ' locked'}${armedPack?.id === id ? ' armed' : ''}" data-pack="${id}" aria-pressed="${THEME.id === id}" ${p.missing ? 'disabled' : ''}>
      <b>${esc(p.theme.short)}</b><small>${esc(sub)}</small></button>`;
  }).join('');
  document.querySelectorAll('.pack-chips').forEach(el => { el.innerHTML = html; });
}
document.addEventListener('click', e => {
  const b = e.target.closest('.pack-chip'); if (!b || b.disabled) return;
  const id = b.dataset.pack, p = PACKS[id], cost = p.theme.unlockCost || 0;
  Sound.play('tap');
  if (S.packs.includes(id)) { if (THEME.id !== id) switchPack(id); return; }
  if (!(armedPack?.id === id && performance.now() - armedPack.at > 400)) {
    armedPack = { id, at: performance.now() };
    setTimeout(() => { if (armedPack?.id === id) { armedPack = null; renderPacks(); } }, 5000);
    return renderPacks();
  }
  armedPack = null;
  if (S.pt < cost) { renderPacks(); return toast(t('notEnough', { n: cost - S.pt })); }
  S.pt -= cost; S.packs.push(id); save();
  Sound.play('unlock');
  toast(t('packUnlocked', { name: p.theme.short }));
  switchPack(id);
  checkAch();
});
function usePack(id) {
  const p = PACKS[id];
  THEME = p.theme; META = p.meta; ROWS = p.rows; TIER = p.tier; BY_TIER = p.byTier; INDEX = p.index;
}
function switchPack(id) {
  if (!PACKS[id]?.rows || busy) return;
  S.pack = id; save();
  usePack(id);
  dexMore = {};
  applyI18n();
  renderMarquee();
}
const speakerSVG = on => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true">
  <path d="M4 9h4l5-4v14l-5-4H4z" fill="currentColor"/>${on ? '<path d="M16 9a4 4 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11"/>' : '<path d="M17 9l5 6M22 9l-5 6"/>'}</svg>`;

function applyI18n() {
  document.documentElement.lang = LANG;
  document.querySelectorAll('[data-i18n]').forEach(el => { el.innerHTML = t(el.dataset.i18n); });
  document.querySelectorAll('[data-i18n-ph]').forEach(el => { el.placeholder = t(el.dataset.i18nPh); });
  document.querySelectorAll('[data-i18n-label]').forEach(el => el.setAttribute('aria-label', t(el.dataset.i18nLabel)));
  document.title = SITE.title;
  $('logo').innerHTML = SITE.logo;
  $('lead').innerHTML = t('lead', { kind: esc(t(THEME.kind)) });
  document.querySelectorAll('.pack').forEach(el => { el.dataset.pack = THEME.id; el.innerHTML = packHTML(THEME.id); });
  $('fx-label').textContent = t(['fx.all', 'fx.sr', 'fx.skip'][FX]);
  renderHeader();
  if (!$('view-dex').hidden) renderDex();
  if (!$('view-ach').hidden) renderAch();
}

function renderMarquee() {
  const rows = Array.from({ length: LITE ? 2 : 3 }, () => Array.from({ length: LITE ? 8 : 10 }, () => Math.floor(Math.random() * ROWS.length)));
  $('marquee').innerHTML = rows.map((r, k) => `<div class="mrow" style="--d:${120 + k * 15}s">${[...r, ...r].map(i => miniHTML(i, { forceLock: !S.owned[ID(i)], plain: true })).join('')}</div>`).join('');
}

// ── Cards
// YouTube avatars come at 240px; ask for a sharper one on big cards.
const sizedPic = (url, px) => url.replace(/=s\d+(-|$)/, `=s${px}$1`);
// Compact subscriber count; Vietnamese uses long words ("705 nghìn") so it never reads like tier "N".
const fmtSubs = n => new Intl.NumberFormat(LANG, { notation: 'compact', compactDisplay: LANG === 'vi' ? 'long' : 'short', maximumFractionDigits: 1 }).format(n);

function picHTML(i, cls = '', px = 240) {
  const [, name, , pic] = ROWS[i];
  return `<span class="pic ${cls}"><span class="initial">${esc([...name][0] || '?')}</span>${pic ? `<img src="${esc(sizedPic(pic, px))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}</span>`;
}

// GOAT tribute text, all from data: Wikidata description and years, plus why the community data picked them.
function tribute(i) {
  const g = ROWS[i][11] || {}, c = META?.community || {};
  const desc = g.desc?.[LANG] || g.desc?.en || g.desc?.ja || '';
  const years = g.born ? (g.died ? `${g.born}–${g.died}` : t('since', { y: g.born })) : '';
  const why = c.metric === 'vocadb' ? t('whyVocadb', { n: ROWS[i][10] }) : t('whyWiki', { n: ROWS[i][10] });
  return { desc, years, why, memoriam: !!g.died, died: g.died, born: g.born };
}

function cardHTML(i, { isNew = false, fav = false } = {}) {
  const [, name, alt, , , desc, subs, handle] = ROWS[i], tier = TIER[i], T = TIER_NAMES[tier];
  const stat = subs != null ? [t('subs'), fmtSubs(subs)] : [t('rank'), '#' + (i + 1)];
  const size = name.length > 22 ? ' xl' : name.length > 14 ? ' long' : '';
  const g = tier === 6 ? tribute(i) : null;
  return `<article class="card big t${tier}${g?.memoriam ? ' memoriam' : ''}" data-i="${i}">
    <div class="frame"><div class="face">
      <div class="art">${picHTML(i, '', 600)}<span class="shine"></span>
        <div class="art-top"><span class="badge">${T}</span>${g ? '<span class="crown" aria-hidden="true">♛</span>' : `<span class="stars" aria-label="${T}">${'★'.repeat(tier + 1)}</span>`}</div>
        ${g?.memoriam ? `<span class="ribbon">${esc(t('inMemoriam'))} · ${esc(g.born || '')}–${esc(g.died)}</span>` : ''}
        ${isNew ? '<span class="new">NEW</span>' : fav ? `<span class="favb">${esc(t('favBadge'))}</span>` : ''}
        <div class="art-name"><span class="nm${size}">${esc(name)}</span><small>${esc(handle ? '@' + handle : alt || t(THEME.kind))}</small></div>
      </div>
      <div class="info">
        <div class="stat"><small>${esc(stat[0])}</small><b>${esc(stat[1])}</b></div>
        ${g ? `<div class="tribute"><b>${esc(t('goatTitle'))}</b>${g.desc ? `<span>${esc(g.desc)}${g.years && !g.memoriam ? ` · ${esc(g.years)}` : ''}</span>` : ''}<em>${esc(g.why)}</em></div>`
          : desc ? `<p class="desc">${esc(desc)}</p>` : ''}
        <div class="foot"><span>${esc(THEME.short)}</span><span>${T} · No.${String(i + 1).padStart(4, '0')}<i>/${ROWS.length}</i></span></div>
      </div>
    </div></div>
    <div class="holo"></div><div class="glare"></div>
  </article>`;
}

function songsHTML(i) {
  const songs = ROWS[i][9] || [];
  if (!songs.length) return '';
  const label = t(THEME.featured === 'video' ? 'topVideo' : 'topSongs');
  return `<section class="songs" aria-label="${esc(label)}"><h4>${THEME.featured === 'video' ? '▶' : '♪'} ${esc(label)}</h4>${songs.map(([name, jp, url, thumb, year, views], k) =>
    `<a class="song" href="${esc(url)}" target="_blank" rel="noopener" style="--k:${k}">
      <span class="sthumb">${thumb ? `<img src="${esc(thumb.replace(/\/default\.jpg$/, '/mqdefault.jpg'))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}<i>▶</i></span>
      <span class="sinfo"><b>${esc(name)}</b><small>${esc([jp, views != null ? t('views', { n: fmtSubs(views) }) : '', year].filter(Boolean).join(' · '))}</small></span></a>`).join('')}</section>`;
}

// Pack art in the look of a vocal-synth editor: piano keys, a piano roll with note blocks and a playhead,
// and a glowing waveform. No character art.
const PACK_WAVE = (() => {
  let d = 'M0 20';
  for (let x = 2; x <= 160; x += 2) d += ` L${x} ${(20 + Math.sin(x * 0.19) * Math.sin(x * 0.043 + 0.6) * 15 + Math.sin(x * 0.85) * 1.6).toFixed(1)}`;
  return d;
})();
const PACK_NOTES = [[4, 14, 18, 0], [24, 30, 12, 0], [38, 22, 22, 1], [62, 38, 10, 0], [74, 26, 20, 0], [8, 54, 26, 1], [36, 62, 14, 0], [52, 50, 24, 0], [78, 66, 16, 1], [18, 80, 20, 0], [44, 86, 12, 0], [60, 76, 26, 0]];
// Minecraft-style pack: a grid of pixel blocks (grass on top, dirt then stone, a few diamonds). Generic blocks only.
const PX_COLS = 12, PX_ROWS = 18;
const PACK_PIXELS = (() => {
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const out = [];
  for (let y = 0; y < PX_ROWS; y++) for (let x = 0; x < PX_COLS; x++) {
    const r = rnd();
    out.push(y < 2 ? (r < 0.5 ? 'g1' : r < 0.85 ? 'g2' : 'g3') : y < 3 ? (r < 0.4 ? 'g2' : 'd1') : y < 8 ? (r < 0.45 ? 'd1' : r < 0.8 ? 'd2' : 'd3')
      : (r < 0.035 ? 'dia' : r < 0.45 ? 's1' : r < 0.8 ? 's2' : 's3'));
  }
  return out;
})();
const CHAT = ['8888', 'kawaii!', '草', '♡♡♡', 'LOL', 'かわいい', 'gg', 'wwww', 'POG', '❤'];
function packHTML(id = 'vocaloid') {
  if (id === 'vtuber') return `<span class="pack-top"><small>OPEN HERE ✂</small></span>
    <span class="pack-body">
      <span class="vt-glow" aria-hidden="true"></span>
      <span class="vt-bar" aria-hidden="true"><b>● LIVE</b><i>◉ 12.4K</i></span>
      <span class="vt-chat" aria-hidden="true">${CHAT.map((c, k) => `<i style="--k:${k};--x:${k % 2 ? 4 + (k * 7) % 14 : 66 + (k * 5) % 14}%">${esc(c)}</i>`).join('')}</span>
      <span class="pk-brand kind">${esc(THEME.short)}</span>
      <span class="pk-logo">GACHA</span>
      <span class="vt-hearts" aria-hidden="true"><i>♡</i><i>♡</i><i>♡</i></span>
      <span class="pk-foot"><span>ON AIR</span><span>1 CARD · 6 RARITIES</span></span></span>
    <span class="pk-sheen"></span><span class="slit"></span><span class="beam"></span>`;
  if (id === 'minecraft') return `<span class="pack-top"><small>OPEN HERE ✂</small></span>
    <span class="pack-body">
      <span class="mc-px" aria-hidden="true">${PACK_PIXELS.map(c => `<i class="${c}"></i>`).join('')}</span>
      <span class="pk-brand kind">${esc(THEME.short)}</span>
      <span class="pk-logo">GACHA</span>
      <span class="pk-foot"><span>1 CARD · 6 RARITIES</span></span></span>
    <span class="pk-sheen"></span><span class="slit"></span><span class="beam"></span>`;
  return `<span class="pack-top"><small>OPEN HERE ✂</small></span>
    <span class="pack-body">
      <span class="pk-roll" aria-hidden="true">${PACK_NOTES.map(([l, tp, w, m]) => `<i class="${m ? 'm' : ''}" style="left:${l}%;top:${tp}%;width:${w}%"></i>`).join('')}<b class="pk-head"></b></span>
      <span class="pk-keys" aria-hidden="true"></span>
      <span class="pk-tag">VOCAL SYNTH · CARD PACK</span>
      <span class="pk-brand kind">${esc(THEME.short)}</span>
      <span class="pk-logo">GACHA</span>
      <svg class="pk-wave" viewBox="0 0 160 40" preserveAspectRatio="none" aria-hidden="true"><path d="${PACK_WAVE}" pathLength="100"/></svg>
      <span class="pk-foot"><span>01</span><span>1 CARD · 6 RARITIES</span></span>
      <span class="pk-corner"></span></span>
    <span class="pk-sheen"></span><span class="slit"></span><span class="beam"></span>`;
}

function miniHTML(i, { isNew = false, forceLock, plain = false } = {}) {
  const id = ID(i), have = S.owned[id] || 0, tier = TIER[i], locked = forceLock ?? !have;
  const tag = plain ? 'span' : 'button';
  return `<${tag} class="mini t${tier}${locked ? ' locked' : ''}" data-i="${i}" ${plain ? '' : `aria-label="${esc(locked ? '???' : ROWS[i][1])}"`}>
    <span class="mart">${picHTML(i, 'micon')}<span class="mb">${TIER_NAMES[tier]}</span>
      ${isNew ? '<span class="mnew">NEW</span>' : ''}${!locked && have > 1 && !plain ? `<span class="mcount">×${have}</span>` : ''}
      ${S.fav.includes(id) && !locked && !plain ? '<span class="mfav">♥</span>' : ''}</span>
    <span class="mn">${locked ? '？？？' : esc(ROWS[i][1])}</span>
    <span class="minfo">${ROWS[i][6] != null ? `<b class="msubs">${esc(fmtSubs(ROWS[i][6]))}</b>` : ''}<span class="mno">No.${i + 1}</span></span></${tag}>`;
}

// Pointer tilt, eased toward the target each frame so it never jitters.
function tilt(card) {
  if (!card) return;
  let tx = 0, ty = 0, x = 0, y = 0, raf = 0;
  const step = () => {
    x += (tx - x) * 0.18; y += (ty - y) * 0.18;
    card.style.setProperty('--rx', (-y * 16).toFixed(2) + 'deg');
    card.style.setProperty('--ry', (x * 16).toFixed(2) + 'deg');
    card.style.setProperty('--mx', ((x + 0.5) * 100).toFixed(1) + '%');
    card.style.setProperty('--my', ((y + 0.5) * 100).toFixed(1) + '%');
    raf = Math.abs(tx - x) + Math.abs(ty - y) > 0.001 ? requestAnimationFrame(step) : 0;
  };
  const kick = () => { if (!raf) raf = requestAnimationFrame(step); };
  card.addEventListener('pointermove', e => {
    const r = card.getBoundingClientRect();
    tx = (e.clientX - r.left) / r.width - 0.5; ty = (e.clientY - r.top) / r.height - 0.5; kick();
  });
  card.addEventListener('pointerleave', () => { tx = 0; ty = 0; kick(); });
}

// ── Stage helpers (every wait is skippable by tapping the stage)
let skip = false, cur = null, busy = false, flipAll = false;
const wait = ms => new Promise(res => {
  const done = () => { clearTimeout(id); if (cur === done) cur = null; res(); };
  const id = setTimeout(done, ms * SPEED);
  cur = done;
  if (skip) done();
});
// A tap only fast-forwards the current phase, and taps in the first 0.7s are ignored:
// the click that opened the pack (or a double-click) must not skip the whole show.
let stageStart = 0;
const tapStage = () => {
  if (performance.now() - stageStart < 700) return;
  flipAll = true;
  cur?.();
};

// Smooth decaying shake: many frames along a sine path instead of a few hard jumps.
function shake(tier, scale = 1) {
  if (RM) return;
  const [x, y, ms] = SHAKE[tier], n = 18;
  const frames = Array.from({ length: n }, (_, k) => {
    const d = (1 - k / n) ** 1.6 * scale, a = k * 2.2;
    return { transform: `translate(${(Math.sin(a) * Math.max(x, 1) * d).toFixed(2)}px, ${(Math.cos(a * 1.3) * y * d).toFixed(2)}px)` };
  });
  $('stage-inner').animate([...frames, { transform: 'none' }], { duration: ms * 1.3, easing: 'linear' });
}
// ── Canvas particles: additive glowing dots, 4-point stars, and fluttering paper confetti.
const RAINBOW = ['#ff8fbf', '#ffe27a', '#8ff0c2', '#8fc6ff', '#c9a2ff', '#ffffff'];
const P = (() => {
  let cv, ctx, parts = [], emitters = [], raf = 0, last = 0;
  const sprites = {};
  const rnd = (a, b) => a + Math.random() * (b - a);
  const pick = a => a[Math.floor(Math.random() * a.length)];
  function ensure() {
    if (cv) return;
    cv = document.createElement('canvas');
    cv.className = 'fx-canvas';
    $('stage').append(cv);
    ctx = cv.getContext('2d');
    resize(); addEventListener('resize', resize);
  }
  function resize() {
    if (!cv) return;
    const d = Math.min(LITE ? 1 : 1.5, devicePixelRatio || 1); // particles are soft; full retina resolution is wasted work
    cv.width = innerWidth * d; cv.height = innerHeight * d;
    ctx.setTransform(d, 0, 0, d, 0, 0);
  }
  // Pre-rendered soft glow per colour (cheap to draw hundreds of).
  // Accepts #rrggbb or rgb(r, g, b) (a GOAT's avatar colour) and returns #rrggbb so alpha can be appended.
  const toHex = c => { const m = c.match(/rgb\(\s*(\d+)\D+(\d+)\D+(\d+)/); return m ? '#' + m.slice(1, 4).map(v => (+v).toString(16).padStart(2, '0')).join('') : c.slice(0, 7); };
  function sprite(color) {
    if (sprites[color]) return sprites[color];
    const hex = toHex(color);
    const c = document.createElement('canvas'); c.width = c.height = 64;
    const g = c.getContext('2d'), gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
    gr.addColorStop(0, '#fff'); gr.addColorStop(0.18, hex); gr.addColorStop(0.45, hex + '55'); gr.addColorStop(1, hex + '00');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    return (sprites[color] = c);
  }
  function add(p) {
    ensure();
    parts.push(Object.assign({ age: 0, rot: 0, vr: 0, g: 0, drag: 0.96, flip: 0, vf: 0 }, p));
    if (!raf) { last = 0; raf = requestAnimationFrame(loop); }
  }
  function star(x, y, r) {
    ctx.beginPath();
    for (let k = 0; k < 8; k++) { const a = k * Math.PI / 4, rr = k % 2 ? r * 0.28 : r; ctx.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); }
    ctx.closePath(); ctx.fill();
  }
  function loop(t) {
    const dt = last ? Math.min(0.05, (t - last) / 1000) : 0.016; last = t;
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    for (const e of emitters) { e.left -= dt; e.acc += dt * e.rate; while (e.acc >= 1) { e.acc--; e.spawn(); } }
    emitters = emitters.filter(e => e.left > 0);
    parts = parts.filter(p => (p.age += dt) < p.life);
    for (const p of parts) {
      const f = Math.pow(p.drag, dt * 60);
      p.vx *= f; p.vy = p.vy * f + p.g * dt;
      p.x += p.vx * dt; p.y += p.vy * dt; p.rot += p.vr * dt; p.flip += p.vf * dt;
      const k = p.age / p.life, a = p.fadeIn && k < 0.15 ? k / 0.15 : Math.min(1, (1 - k) * 2.2);
      ctx.globalAlpha = Math.max(0, a);
      if (p.type === 'confetti') {
        ctx.globalCompositeOperation = 'source-over';
        ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.rot); ctx.scale(Math.cos(p.flip), 1);
        ctx.fillStyle = p.color; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.fillStyle = '#ffffff40'; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h * 0.35);
        ctx.restore();
      } else {
        ctx.globalCompositeOperation = 'lighter';
        const s = p.size * (p.shrink ? 1 - k * 0.6 : 1);
        ctx.drawImage(sprite(p.color), p.x - s * 2, p.y - s * 2, s * 4, s * 4);
        if (p.type === 'star') { ctx.fillStyle = '#fff'; star(p.x, p.y, s * 1.6); }
      }
    }
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    raf = parts.length || emitters.length ? requestAnimationFrame(loop) : 0;
  }
  return {
    // Radial explosion from (x, y) that slows down: glowing dots, some stars.
    burst(x, y, { n = 60, colors = RAINBOW, speed = [250, 900], size = [2, 6], life = [0.7, 1.6], stars = 0.15, g = 60 } = {}) {
      n = Math.round(n * PMUL);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2, v = rnd(...speed);
        add({ type: Math.random() < stars ? 'star' : 'glow', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g, drag: 0.9, size: rnd(...size), life: rnd(...life), color: pick(colors), shrink: true });
      }
    },
    // Particles drawn in from a wide ring, all arriving at (x, y) after `dur` seconds.
    converge(x, y, { n = 80, colors = RAINBOW, radius = 500, dur = 1.1 } = {}) {
      n = Math.round(n * PMUL);
      for (let k = 0; k < n; k++) {
        const a = Math.random() * Math.PI * 2, r = radius * rnd(0.6, 1.1), d = dur * rnd(0.7, 1);
        add({ type: 'glow', x: x + Math.cos(a) * r, y: y + Math.sin(a) * r, vx: -Math.cos(a) * r / d, vy: -Math.sin(a) * r / d, drag: 1, size: rnd(1.5, 4), life: d, color: pick(colors), fadeIn: true });
      }
    },
    // Paper confetti falling across the screen with a flutter.
    confetti(n, colors) {
      n = Math.round(n * PMUL);
      for (let k = 0; k < n; k++) {
        add({ type: 'confetti', x: rnd(0, innerWidth), y: rnd(-innerHeight * 0.3, -10), vx: rnd(-70, 70), vy: rnd(60, 240), g: 260, drag: 0.985,
          w: rnd(6, 11), h: rnd(9, 16), rot: rnd(0, 6.3), vr: rnd(-6, 6), vf: rnd(5, 12), life: rnd(2.4, 3.6), color: pick(colors) });
      }
    },
    // Slow glowing motes rising around a rectangle for `dur` seconds (afterglow).
    drift(rect, { rate = 18, dur = 4, colors = RAINBOW } = {}) {
      emitters.push({ left: dur, acc: 0, rate, spawn: () => add({ type: Math.random() < 0.25 ? 'star' : 'glow', x: rnd(rect.left - 30, rect.right + 30), y: rnd(rect.top + rect.height * 0.4, rect.bottom + 20),
        vx: rnd(-12, 12), vy: rnd(-70, -30), drag: 0.995, size: rnd(1.5, 3.5), life: rnd(1.4, 2.6), color: pick(colors), fadeIn: true }) });
      if (!raf) { ensure(); last = 0; raf = requestAnimationFrame(loop); }
    },
    clear() { parts = []; emitters = []; if (ctx) ctx.clearRect(0, 0, innerWidth, innerHeight); },
  };
})();
const centerOf = el => { const r = el.getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2, r]; };

function confetti(n, colors) { if (n) P.confetti(n, colors.length ? colors : RAINBOW); }

// One soft full-screen white bloom (a single fade, not a strobe).
function whiteout(peak = 0.92) {
  const w = document.createElement('div');
  w.className = 'whiteout'; $('stage').append(w);
  w.animate([{ opacity: 0 }, { opacity: RM ? Math.min(peak, 0.5) : peak, offset: 0.12 }, { opacity: 0 }], { duration: 1000, easing: 'ease-out' }).onfinish = () => w.remove();
}
function flash() {
  if (RM) return;
  $('flash').animate([{ opacity: 0, background: '#fff' }, { opacity: 1, background: '#fff' }, { opacity: 0.8, background: '#000' }, { opacity: 0.9, background: '#fff' }, { opacity: 0 }], { duration: 460 });
}
function ring(color) {
  const r = document.createElement('span');
  r.className = 'ring'; r.style.borderColor = color;
  $('bag-wrap').append(r);
  r.animate([{ transform: 'scale(.6)', opacity: 1 }, { transform: 'scale(2.4)', opacity: 0 }], { duration: 650, easing: 'ease-out' }).onfinish = () => r.remove();
}
// Big soft bloom + two shockwave rings centred on an element. Not a strobe, so it also runs with reduced motion.
function burst(tier, el) {
  const host = $('stage-inner'), h = host.getBoundingClientRect(), r = (el || $('reveal')).getBoundingClientRect();
  const x = r.left + r.width / 2 - h.left, y = r.top + r.height / 2 - h.top;
  const put = (cls, color) => { const n = document.createElement('span'); n.className = cls; n.style.left = x + 'px'; n.style.top = y + 'px'; if (color) n.style.setProperty('--g', color); host.append(n); return n; };
  const b = put(`burst${tier === 5 ? ' rainbow' : ''}`, tier === 6 ? (getComputedStyle($('stage')).getPropertyValue('--pc').trim() || GLOW[6]) : GLOW[tier]);
  b.animate([{ transform: 'translate(-50%,-50%) scale(.15)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(1.7)', opacity: 0 }],
    { duration: 900, easing: 'cubic-bezier(.15,.7,.3,1)' }).onfinish = () => b.remove();
  (tier >= 5 ? [0, 130, 280] : [0, 140]).forEach(d => {
    const s = put(`shock${tier === 5 ? ' rainbow' : ''}`, GLOW[tier]);
    s.animate([{ transform: 'translate(-50%,-50%) scale(.25)', opacity: 1 }, { transform: 'translate(-50%,-50%) scale(3.2)', opacity: 0 }],
      { duration: 800, delay: d, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'backwards' }).onfinish = () => s.remove();
  });
}
// ✦ sparkles popping around an element's edges.
const SPARK = { 6: ['#ffd76a', '#fff1c2', '#ffffff'], 2: ['#e1d2ff', '#fff'], 3: ['#ffe08a', '#fff6d0', '#ffcf40'], 4: ['#ff8fa3', '#fff', '#ffcf40'], 5: ['#ff8fbf', '#ffe27a', '#8ff0c2', '#8fc6ff', '#c9a2ff'] };
function sparkles(tier, el, n) {
  if (!SPARK[tier] || !el) return;
  const r = el.getBoundingClientRect();
  for (let k = 0; k < n; k++) {
    const s = document.createElement('i');
    s.className = 'spark'; s.textContent = '✦';
    const side = Math.random();
    const px = side < 0.5 ? r.left + Math.random() * r.width : (Math.random() < 0.5 ? r.left : r.right);
    const py = side < 0.5 ? (Math.random() < 0.5 ? r.top : r.bottom) : r.top + Math.random() * r.height;
    s.style.left = px + (Math.random() - 0.5) * 50 + 'px'; s.style.top = py + (Math.random() - 0.5) * 50 + 'px';
    s.style.color = SPARK[tier][k % SPARK[tier].length];
    s.style.fontSize = 12 + Math.random() * 18 + 'px';
    $('fx-layer').append(s);
    s.animate([{ transform: 'translate(-50%,-50%) scale(0) rotate(-60deg)', opacity: 0 }, { transform: 'translate(-50%,-50%) scale(1.2) rotate(0)', opacity: 1, offset: 0.35 },
      { transform: 'translate(-50%,-50%) scale(0) rotate(60deg)', opacity: 0 }], { duration: 700 + Math.random() * 500, delay: k * 45 + Math.random() * 120, easing: 'ease-out', fill: 'backwards' }).onfinish = () => s.remove();
  }
}

// A GOAT's own colour: the dominant saturated colour of their avatar (falls back to gold if the image can't be read).
const PC = {};
function personalColor(i) {
  if (i in PC) return Promise.resolve(PC[i]);
  return new Promise(res => {
    const url = ROWS[i][3];
    const done = v => { if (!(i in PC)) PC[i] = v; res(PC[i]); };
    if (!url) return done(null);
    const img = new Image();
    img.crossOrigin = 'anonymous'; img.referrerPolicy = 'no-referrer';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 24;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 24, 24);
        const d = g.getImageData(0, 0, 24, 24).data;
        let r = 0, gr = 0, b = 0, w = 0;
        for (let k = 0; k < d.length; k += 4) {
          const mx = Math.max(d[k], d[k + 1], d[k + 2]), mn = Math.min(d[k], d[k + 1], d[k + 2]);
          const wt = (mx ? (mx - mn) / mx : 0) ** 2 * (mx / 255);
          r += d[k] * wt; gr += d[k + 1] * wt; b += d[k + 2] * wt; w += wt;
        }
        if (w < 1) return done(null); // greyscale avatar: keep gold
        const R = r / w, G = gr / w, B = b / w, f = Math.min(2.4, 235 / Math.max(R, G, B, 1));
        done(`rgb(${Math.round(R * f)}, ${Math.round(G * f)}, ${Math.round(B * f)})`);
      } catch { done(null); }
    };
    img.onerror = () => done(null);
    setTimeout(() => done(null), 2500);
    img.src = sizedPic(url, 96);
  });
}

function flyPt(n) {
  const el = document.createElement('span');
  el.className = 'flypt'; el.textContent = `+${n}pt`;
  document.body.append(el);
  const chip = $('pt-chip').getBoundingClientRect();
  el.animate([{ transform: 'translate(-50%,0) scale(1)', opacity: 1 },
    { transform: `translate(${chip.left - innerWidth / 2}px, ${chip.top - innerHeight * 0.55}px) scale(.6)`, opacity: 0.2 }],
    { duration: 520 * SPEED + 200, easing: 'ease-in', delay: 150 }).onfinish = () => { el.remove(); renderHeader(); $('pt-chip').animate([{ transform: 'scale(1.15)' }, { transform: 'none' }], 250); Sound.play('coin'); };
}

function setGlow(level) {
  const w = $('bag-wrap'); // glow, tear-line slit and beam all read --g from here
  w.classList.toggle('rainbow', level === 5);
  w.style.setProperty('--g', GLOW[level]);
}

// ── Opening steps. Each is used by the real pull and is also a button on the ?demo panel.
const STEP = {
  // Pack flies in.
  async enter() {
    const w = $('bag-wrap');
    w.className = 'bag-wrap'; void w.offsetWidth; // restart the CSS animation
    w.className = 'bag-wrap enter';
    Sound.play('whoosh');
    await wait(300);
  },
  // Shake harder and leak light through the tear line; the colour climbs step by step to the true tier.
  async charge(tier, promo = PROMO[tier], scale = 1) {
    const wrap = $('bag-wrap');
    let level = tier - promo;
    const dur = CHARGE[tier] * scale;
    wrap.className = 'bag-wrap charging';
    wrap.style.setProperty('--ramp', dur * SPEED + 'ms');
    wrap.style.setProperty('--amp', '0.5px');
    setTimeout(() => wrap.style.setProperty('--amp', (tier * 1.2 + 1.4) + 'px'), 20); // next tick so the ramp transition runs
    Sound.play('riser', dur * SPEED / 1000, tier);
    const crinkle = setInterval(() => Sound.play('rustle', level), 190);
    try {
      await wait(dur * 0.16);
      setGlow(level); wrap.classList.add('lit');
      wrap.style.setProperty('--open', 0.25 + level * 0.08);
      if (tier >= 3) { $('stage').classList.add('focus'); Sound.play('focus'); }
      const seg = (dur * 0.74) / Math.max(1, promo);
      for (let k = 1; k <= promo; k++) {
        await wait(seg);
        level++;
        setGlow(level); ring(GLOW[level]); Sound.play('promo', k); vib(20 + k * 10);
        wrap.style.setProperty('--open', 0.25 + level * 0.15);
      }
      if (!promo) await wait(dur * 0.74);
      if (FREEZE[tier]) { wrap.classList.add('freeze'); await wait(FREEZE[tier]); }
    } finally { clearInterval(crinkle); Sound.play('riserStop'); }
  },
  // Top strip flies off, a beam shoots up.
  async tear() {
    $('bag-wrap').classList.add('torn');
    Sound.play('tear'); vib(25);
    await wait(320);
  },
  // One continuous move of the same card: it slides up out of the pack's mouth (small), then zooms to the
  // centre at full size. Offsets are measured from the real pack position, so nothing jumps.
  async rise(idx, { isNew = false, fav = false, anim = true } = {}) {
    const tier = TIER[idx];
    $('reveal').innerHTML = `<div class="flipcard t${tier}${anim ? '' : ' instant'}"><div class="cback"><span>♪</span></div><div class="cfront">${cardHTML(idx, { isNew, fav })}</div></div>${songsHTML(idx)}`;
    const fc = $('reveal').firstElementChild;
    if (anim) {
      const p = $('bag').getBoundingClientRect(), c = fc.getBoundingClientRect();
      const dx = p.left + p.width / 2 - (c.left + c.width / 2), dy = p.top + p.height / 2 - (c.top + c.height / 2);
      const small = p.width * 0.8 / c.width; // card starts a bit narrower than the pack
      const D = 900;
      Sound.play('rise');
      const a = fc.animate([
        { transform: `translate(${dx}px, ${dy + p.height * 0.12}px) scale(${small})`, opacity: 0, offset: 0 },
        { transform: `translate(${dx}px, ${dy - p.height * 0.52}px) scale(${small})`, opacity: 1, offset: 0.42 },
        { transform: `translate(${dx * 0.3}px, ${dy * 0.3 - 20}px) scale(${(small + 1) / 2 + 0.06})`, offset: 0.72 },
        { transform: 'none', opacity: 1, offset: 1 },
      ], { duration: D, easing: 'cubic-bezier(.33,.66,.25,1)' });
      setTimeout(() => Sound.play('whoosh'), D * 0.42);
      await wait(D);
      if (a.playState === 'running') a.finish(); // a tap fast-forwards to the end pose
    }
    $('bag-wrap').className = 'bag-wrap gone';
    $('stage').classList.remove('focus');
    return fc;
  },
  // LR only: the room goes dark and quiet, the card back cracks with rainbow light while light is pulled in
  // from all around, then the letters slam. The explosion follows in impact().
  async legend(fc) {
    $('stage').classList.add('lr-dim');
    $('rays').className = 'rays';
    fc.classList.add('charged', 'cracking');
    fc.querySelector('.cback').insertAdjacentHTML('beforeend', `<svg class="cracks" viewBox="0 0 100 140" preserveAspectRatio="none" aria-hidden="true">${
      ['50,70 44,55 47,41 38,24 41,8 36,0', '50,70 58,58 55,44 66,30 63,14 70,0', '50,70 33,72 22,64 8,70 0,66', '50,70 67,75 80,68 92,74 100,70',
        '50,70 44,86 48,100 39,118 42,140', '50,70 57,88 53,104 62,122 59,140', '50,70 36,58 24,46', '50,70 64,84 76,98']
        .map((pts, i) => `<polyline points="${pts}" pathLength="100" style="--i:${i};stroke:${RAINBOW[i % 5]}"/>`).join('')}</svg>`);
    const [x, y] = centerOf(fc);
    P.converge(x, y, { n: 110, radius: Math.max(innerWidth, innerHeight) * 0.65, dur: 1.15 });
    Sound.play('lrSwell', 1.3);
    const ticks = setInterval(() => Sound.play('crack'), 140);
    try { await wait(1300); } finally { clearInterval(ticks); }
    await STEP.slam(5, fc);
  },
  // GOAT: the room falls dark and silent, embers in the legend's own colour rise, and a title card introduces them
  // with their Wikipedia description and years (In memoriam if they have passed away). Then the letters slam.
  async goat(fc, idx) {
    const g = tribute(idx), color = (await Promise.race([personalColor(idx), new Promise(r => setTimeout(() => r(null), 200))])) || GLOW[6];
    const st = $('stage');
    st.style.setProperty('--pc', color);
    fc.querySelector('.card')?.style.setProperty('--pc', color);
    st.classList.add('goat-dim');
    if (g.memoriam) st.classList.add('memoriam');
    $('rays').className = 'rays';
    Sound.play('riserStop');
    Sound.play(g.memoriam ? 'memoriam' : 'goatIntro');
    fc.classList.add('charged', 'goatback');
    P.drift({ left: 0, right: innerWidth, top: innerHeight * 0.55, bottom: innerHeight, height: innerHeight * 0.45 }, { dur: 7, rate: 20, colors: [color, '#ffd76a', '#fff1c2'] });
    const gt = $('goat-text');
    const nm = [...(ROWS[idx][11]?.label || ROWS[idx][1])];
    gt.innerHTML = `<small>${esc(t(g.memoriam ? 'inMemoriam' : 'legendArrives'))}</small>
      <b class="gname" aria-label="${esc(nm.join(''))}">${nm.map((ch, k) => `<span style="--i:${k}">${ch === ' ' ? '&nbsp;' : esc(ch)}</span>`).join('')}</b>
      <strong class="orn" aria-hidden="true">◆ ──── ♛ ──── ◆</strong>${g.desc ? `<span class="gdesc">${esc(g.desc)}</span>` : ''}${g.years ? `<em>${esc(g.years)}</em>` : ''}<i>${esc(g.why)}</i>`;
    gt.className = 'goat-text show ' + (g.memoriam ? 'elegant' : 'hero');
    await wait(g.memoriam ? 4200 : 3400);
    if (!g.memoriam) Sound.play('roll', 0.55);
    gt.className = gt.className.replace('show', 'out');
    await wait(450);
    gt.className = 'goat-text';
    st.classList.remove('goat-dim');
    burst(6, fc);
    await STEP.slam(6, fc);
  },
  // SR+: the card back hums and glows while the tier letters slam in; the letters fade as the flip starts.
  async slam(tier, fc) {
    fc?.classList.add('charged');
    $('slam').classList.remove('out');
    $('slam').innerHTML = `<b class="t${tier}">${TIER_NAMES[tier]}</b>`;
    Sound.play(tier === 6 ? 'braam' : 'slam'); vib(tier === 6 ? [60, 40, 200] : 40);
    await wait(SLAM[tier] + 140);
    $('slam').classList.add('out');
    setTimeout(() => { $('slam').innerHTML = ''; $('slam').classList.remove('out'); }, 260);
  },
  // Flip to the face; resolves when the face is showing.
  async flip(fc, tier, anim = true) {
    fc.classList.remove('charged', 'cracking', 'goatback');
    fc.classList.add('on');
    Sound.play('flip', 4);
    if (anim) await new Promise(r => setTimeout(r, 160 * SPEED)); // back squeezed shut: the face opens now
    tilt(fc.querySelector('.card'));
    Sound.play('hit', tier, !!fc.querySelector('.card.memoriam'));
  },
  // Impact: rays, screen shake, flash, confetti, aura.
  impact(tier, card) {
    if (tier >= 2) {
      $('rays').style.setProperty('--g', GLOW[tier]); $('rays').className = `rays on${tier === 5 ? ' rainbow' : ''}`;
      burst(tier, card);
      sparkles(tier, card, [0, 0, 6, 12, 16, 24][tier]);
      card?.classList.add('sweep');
      if (card) {
        const [x, y] = centerOf(card), cols = SPARK[tier];
        P.burst(x, y, { n: [0, 0, 26, 50, 80, 170, 200][tier], colors: tier === 6 ? [...cols, getComputedStyle($('stage')).getPropertyValue('--pc').trim() || '#ffd76a'] : cols, speed: tier >= 5 ? [300, 1300] : [220, 800], size: tier >= 5 ? [2, 7] : [1.5, 5], stars: tier >= 4 ? 0.25 : 0.12 });
      }
    }
    if (tier === 6) {
      const mem = $('stage').classList.contains('memoriam');
      $('rays').className = 'rays on gold';
      $('stage').classList.add('goat');
      whiteout(mem ? 0.45 : 0.85);
      if (card) setTimeout(() => P.drift(card.getBoundingClientRect(), { dur: mem ? 9 : 6, rate: mem ? 26 : 16, colors: ['#ffd76a', '#fff1c2', getComputedStyle($('stage')).getPropertyValue('--pc').trim() || '#ffd76a'] }), 500);
      if (mem) { shake(0); card?.classList.add('aura'); return; } // a quiet tribute: no shake or confetti
    }
    if (tier === 5) {
      $('stage').classList.remove('lr-dim'); $('stage').classList.add('lr');
      whiteout();
      if (card) setTimeout(() => P.drift(card.getBoundingClientRect(), { dur: 5, rate: 16 }), 600); // afterglow
    }
    shake(tier); vib([30, 60, 120, 200, 300, 400][tier]);
    if (tier >= 3) flash();
    confetti(CONFETTI[tier], CONF_COLORS[tier]);
    card?.classList.add('aura');
  },
};

async function charge(tier, promo, scale) {
  await STEP.enter();
  await STEP.charge(tier, promo, scale);
  await STEP.tear();
}

function resetStage() {
  $('bag-wrap').className = 'bag-wrap';
  $('bag-wrap').style.removeProperty('--open');
  $('stage').className = 'stage';
  $('rays').className = 'rays';
  $('goat-text').className = 'goat-text';
  $('stage').style.removeProperty('--pc');
  P.clear();
  $('reveal').innerHTML = ''; $('ten-sum').innerHTML = ''; $('slam').innerHTML = '';
  $('stage-actions').hidden = true; $('hint').hidden = false;
  setGlow(0);
}

// ── Single pull: the card rises out of the torn pack face-down, then flips.
async function showSingle(c, { preview = false } = {}) {
  const { idx, tier, isNew, fav } = c;
  const anim = preview || FX === 0 || (FX === 1 && tier >= 2);
  if (!anim) S.st.skips++;
  if (tier === 6) personalColor(idx);
  if (tier >= 5) preconnectYT(); // warm up now so the GOAT reveal never waits
  // A duplicate SR..LR gets the short show (no colour climb, no letters): the full cinematic stays special for new cards.
  const dup = anim && !isNew && tier >= 2 && tier < 6;
  if (anim) await charge(tier, dup ? 0 : PROMO[tier], dup ? 0.35 : 1);
  const fc = await STEP.rise(idx, { isNew, fav, anim }), card = fc.querySelector('.card');
  if (anim && !dup && tier === 6) await STEP.goat(fc, idx);
  else if (anim && !dup && tier === 5) await STEP.legend(fc);
  else if (anim && !dup && tier >= 2) await STEP.slam(tier, fc);
  if (anim && !dup && tier >= 3) await wait(220); // a beat of silence makes the hit land harder
  await STEP.flip(fc, tier, anim);
  if (anim) STEP.impact(tier, card);
  if (tier >= 5) setTimeout(() => { sayGreeting(idx); tributeClip(idx); }, anim ? 900 : 0); // LR/GOAT: their words + video, after the burst so the player can't hitch it
  $('reveal').querySelector('.songs')?.classList.add('in');
  await new Promise(r => setTimeout(r, anim ? 380 * SPEED : 60));
  if (isNew) { card.querySelector('.new')?.classList.add('pop'); Sound.play('newChime'); }
  else if (fav) Sound.play('newChime');
  flyPt(PT[tier]);
  return LOCK[tier] + (isNew ? 400 : 0);
}

// GOAT tribute: play their most-viewed video (chosen by data) in YouTube's official embedded player, in view and
// unobstructed. youtube-nocookie.com avoids cookies until the viewer interacts. Removed when the stage closes.
// LR/GOAT "voice line": the first sentence of their own channel description, typed out in a speech bubble.
function greeting(idx) {
  const s = (ROWS[idx][5] || '').replace(/https?:\/\/\S+/g, '').replace(/[▼▲※]/g, '').trim().split(/(?<=[.!?。！？])\s+|(?<=[。！？])|\n/)[0].trim();
  return s.length > 90 ? s.slice(0, 88).trimEnd() + '…' : s;
}
function sayGreeting(idx) {
  const txt = greeting(idx), fc = $('reveal').querySelector('.flipcard');
  if (!txt || !fc) return;
  fc.insertAdjacentHTML('afterend', '<p class="greet" role="status"><span></span></p>');
  const el = fc.nextElementSibling.firstElementChild, ch = [...txt];
  let k = 0;
  const iv = setInterval(() => {
    if (!el.isConnected) return clearInterval(iv);
    el.textContent += ch[k];
    if (k % 3 === 0) Sound.play('count', 0.8);
    if (++k >= ch.length) clearInterval(iv);
  }, 35);
}
function preconnectYT() {
  if (document.querySelector('link[data-yt]')) return;
  for (const h of ['https://www.youtube-nocookie.com', 'https://i.ytimg.com', 'https://www.google.com']) {
    const l = document.createElement('link'); l.rel = 'preconnect'; l.href = h; l.dataset.yt = '1'; l.crossOrigin = ''; document.head.append(l);
  }
}
function ytId(url) { return (url || '').match(/(?:youtu\.be\/|[?&]v=|\/embed\/)([\w-]{11})/)?.[1] || null; }
function tributeClip(idx) {
  const f = (ROWS[idx][9] || [])[0], id = f && ytId(f[2]);
  if (!id) return;
  const head = TIER[idx] === 6 ? t(tribute(idx).memoriam ? 'clipMemoriam' : 'clipLegend') : '✦ ' + t('topVideo');
  const html = `<section class="goat-clip songs in" aria-label="${esc(t('tributeClip'))}">
    <h4>${esc(head)}</h4>
    <div class="clip-frame"><iframe src="https://www.youtube-nocookie.com/embed/${id}?autoplay=1&rel=0&playsinline=1" title="${esc(f[0])}"
      allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <small>▶ ${esc(f[0])}</small></section>`;
  const old = $('reveal').querySelector('.songs');
  if (old) old.outerHTML = html; else $('reveal').insertAdjacentHTML('beforeend', html);
}

// ── 10-pull
async function showTen(cards, { preview = false } = {}) {
  cards = [...cards].sort((a, b) => a.tier - b.tier); // best card flips last
  if (FX !== 2) await charge(0, 0); else S.st.skips++;
  skip = false; flipAll = FX === 2;
  $('bag-wrap').className = 'bag-wrap gone';
  $('reveal').innerHTML = `<div class="ten">${cards.map((c, k) => `<div class="flip t${c.tier}" style="--k:${k};--dx:${(2 - k % 5) * 40}%;--rot:${(k % 5 - 2) * 8}deg"><div class="back"></div><div class="front">${miniHTML(c.idx, { isNew: c.isNew, forceLock: false })}</div></div>`).join('')}</div>`;
  const flips = [...$('reveal').querySelectorAll('.flip')];
  Sound.volume(0.55);
  for (let k = 0; k < cards.length; k++) {
    const c = cards[k], el = flips[k];
    if (!flipAll) {
      if (c.tier >= 2 || k === cards.length - 1) {
        el.classList.add('wobble'); Sound.play('hold');
        await wait(Math.max(WOBBLE[c.tier], k === cards.length - 1 ? 280 : 0));
      }
    }
    el.classList.remove('wobble'); el.classList.add('on');
    Sound.play('flip', k);
    if (c.tier >= 2) {
      // Payoff lands when the face opens (half a flip later), with its own bloom and sparkles.
      setTimeout(() => { Sound.play('hit', c.tier); shake(c.tier, 0.5); burst(c.tier, el); sparkles(c.tier, el, [0, 0, 4, 8, 10, 14][c.tier]); const [x, y] = centerOf(el); P.burst(x, y, { n: [0, 0, 12, 24, 36, 70][c.tier], colors: SPARK[c.tier], speed: [150, 520], size: [1.5, 4] }); }, 150);
    }
    if (c.tier >= 3) confetti(CONFETTI[c.tier] / 2, CONF_COLORS[c.tier]);
    if (c.isNew) setTimeout(() => Sound.play('newChime'), 260);
    // Rare cards linger a beat so the hit registers before the next flip.
    if (!flipAll) await wait(c.tier >= 3 ? 520 : c.tier === 2 ? 340 : 150);
  }
  Sound.volume(1);
  const pts = cards.reduce((a, c) => a + PT[c.tier], 0), best = Math.max(...cards.map(c => c.tier)), newN = cards.filter(c => c.isNew).length;
  const subs = cards.reduce((a, c) => a + (ROWS[c.idx][6] || 0), 0);
  // Personal best = highest total subscribers in one 10-pull (like the original); previews never touch the save.
  const record = !preview && subs > (S.bestSubs || 0);
  if (record) S.bestSubs = subs;
  $('stage').style.setProperty('--best', GLOW[best]);
  $('stage').classList.add('tenbg');
  $('ten-sum').innerHTML = `<div class="sum-total"><small>${esc(t('tenTotal'))}</small><b id="sum-n">0</b>${record ? `<em class="best">${esc(t('best'))}</em>` : ''}</div>
    <div class="sum-row"><span><i class="mnew">NEW</i> <b>${newN}</b></span><span>+<b>${pts}</b>pt</span>
    <span>${esc(t('tenBest'))} <b>${fmtSubs(Math.max(subs, S.bestSubs || 0))}</b></span></div>`;
  // Timer, not requestAnimationFrame: rAF pauses in a hidden tab and the pull would never finish.
  const t0 = performance.now(), D = 1100 * SPEED;
  await new Promise(res => {
    const iv = setInterval(() => {
      const p = Math.min(1, (performance.now() - t0) / D), e = 1 - (1 - p) ** 3;
      $('sum-n').textContent = fmtSubs(Math.round(subs * e));
      if (Math.random() < 0.4) Sound.play('count', p);
      if (p >= 1) { clearInterval(iv); res(); }
    }, 33);
  });
  if (record) { Sound.play('best'); confetti(50, CONF_COLORS[5]); }
  renderHeader();
  return LOCK[best];
}

// ── Running a pull
let last = null;
async function run(opts = {}) {
  const { n = 1, min = 0, onlyNew = false, cost = 0 } = opts;
  if (busy || !ROWS.length) return;
  if (!S.packs.includes(THEME.id)) return toast('Pack này đang khoá (chỉ xem trước) — tải lại trang để rút thật.'); // cheat/demo preview of a locked pack
  if (!consented()) { $('consent').classList.remove('nudge'); void $('consent').offsetWidth; $('consent').classList.add('nudge'); return toast(t('consentNeeded')); }
  if (n === 10 && !S.ten && !cost) return openSheet();
  if (cost > S.pt) return toast(t('notEnough', { n: cost - S.pt }));
  const exclude = new Set(), cards = [];
  for (let k = 0; k < n; k++) {
    const idx = draw({ min, onlyNew, exclude });
    if (idx == null) break;
    if (onlyNew) exclude.add(idx);
    cards.push(grant(idx));
  }
  if (!cards.length) return toast(t('complete'));
  S.pt -= cost;
  if (onlyNew) S.st.newPulls += cards.length;
  busy = true; inStage = true; last = opts;
  checkAch({ cards, ten: n === 10 });
  save();
  Sound.unlock();
  resetStage();
  $('stage').hidden = false;
  document.body.classList.add('noscroll');
  skip = false; flipAll = false;
  stageStart = performance.now();
  let lock = 0;
  try { lock = n === 1 ? await showSingle(cards[0]) : await showTen(cards); }
  finally {
    busy = false;
    $('hint').hidden = true;
    $('stage-actions').hidden = false;
    const again = $('again');
    again.disabled = true;
    setTimeout(() => { again.disabled = false; }, lock * SPEED);
    again.textContent = t('again') + (last.cost ? ` (${last.cost}pt)` : '');
    $('share').hidden = n !== 1;
    inStage = false;
    setTimeout(flushToasts, 300);
    lastCards = cards;
  }
}
let lastCards = [];

// Fade an overlay out before hiding it.
function hideOverlay(el, after) {
  if (el.hidden) return;
  el.classList.add('closing');
  setTimeout(() => { el.hidden = true; el.classList.remove('closing'); after?.(); }, 200);
}

function closeStage() {
  if (busy) return;
  document.body.classList.remove('noscroll');
  $('reveal').querySelectorAll('iframe').forEach(f => f.remove()); // stop any tribute video
  hideOverlay($('stage'), () => { P.clear(); renderHeader(); renderMarquee(); });
}

function share(idx) {
  const text = t('shareText', { tier: TIER_NAMES[TIER[idx]], name: ROWS[idx][1], title: THEME.title });
  const url = location.href.split('#')[0];
  S.st.shares++;
  checkAch();
  save();
  if (navigator.share) navigator.share({ text, url }).catch(() => {});
  else window.open(`https://x.com/intent/post?text=${encodeURIComponent(text)}&url=${encodeURIComponent(url)}`, '_blank', 'noopener');
}

// ── Points sheet
let armed = null;
function sheetOptions() {
  const unowned = ROWS.length - haveCount();
  return [
    { key: 'ten', name: 'opt.ten', desc: 'opt.tenD', cost: 150, done: S.ten, act: () => { S.ten = true; Sound.play('unlock'); toast(t('done') + ': ' + t('opt.ten')); } },
    { key: 'new', name: 'opt.new', desc: 'opt.newD', cost: 40, left: unowned, need: 1, act: () => run({ onlyNew: true, cost: 40 }) },
    { key: 'new10', name: 'opt.new10', desc: 'opt.new10D', cost: 400, left: unowned, need: 10, act: () => run({ n: 10, onlyNew: true, cost: 400 }) },
    { key: 'sr', name: 'opt.sr', desc: 'opt.rareD', cost: 180, act: () => run({ min: 2, cost: 180 }) },
    { key: 'ssr', name: 'opt.ssr', desc: 'opt.rareD', cost: 900, act: () => run({ min: 3, cost: 900 }) },
    { key: 'ur', name: 'opt.ur', desc: 'opt.rareD', cost: 6000, act: () => run({ min: 4, cost: 6000 }) },
  ];
}
function renderSheet() {
  $('sheet-list').innerHTML = sheetOptions().map(o => {
    const blocked = o.done || (o.need && o.left < o.need);
    const short = !blocked && S.pt < o.cost;
    const right = o.done ? t('done') : o.need && o.left < o.need ? t('complete')
      : armed?.key === o.key ? t('confirm', { n: o.cost }) : short ? t('notEnough', { n: o.cost - S.pt }) : `${o.cost}pt`;
    return `<button class="opt${armed?.key === o.key ? ' armed' : ''}" data-key="${o.key}" ${blocked || short ? 'disabled' : ''}>
      <span><b>${esc(t(o.name))}</b><small>${esc(t(o.desc))}${o.need && o.left >= o.need ? ' · ' + esc(t('left', { n: o.left })) : ''}</small></span><em>${esc(right)}</em></button>`;
  }).join('');
}
function openSheet() { armed = null; renderSheet(); $('sheet').hidden = false; Sound.play('tap'); }
function closeSheet() { armed = null; hideOverlay($('sheet')); }
$('sheet-list').addEventListener('click', e => {
  const b = e.target.closest('.opt'); if (!b || b.disabled) return;
  const o = sheetOptions().find(x => x.key === b.dataset.key);
  Sound.play('tap');
  // Spends of 100pt+ need a second, deliberate tap.
  if (o.cost >= 100 && !(armed?.key === o.key && performance.now() - armed.at > 400)) {
    if (armed?.key !== o.key) { armed = { key: o.key, at: performance.now() }; setTimeout(() => { if (armed?.key === o.key) { armed = null; renderSheet(); } }, 5000); }
    return renderSheet();
  }
  armed = null;
  if (o.key === 'ten') { S.pt -= o.cost; o.act(); save(); renderSheet(); renderHeader(); return; }
  closeSheet();
  o.act();
});

// ── Collection
let dexShow = 'owned', dexMore = {};
function renderDex() {
  const have = haveCount();
  $('dex-have').textContent = have; $('dex-total').textContent = ROWS.length;
  $('dex-bar').style.width = (have / ROWS.length * 100) + '%';
  $('dex-pct').textContent = (have / ROWS.length * 100).toFixed(1) + '%';
  const q = $('dex-q').value.trim().toLowerCase(), favOnly = $('dex-fav').checked, sort = $('dex-sort').value;
  let html = '';
  for (let tier = 6; tier >= 0; tier--) {
    if (!BY_TIER[tier].length) continue;
    const all = BY_TIER[tier], got = all.filter(i => S.owned[ID(i)]).length;
    let list = all.filter(i => {
      const owned = S.owned[ID(i)];
      if (dexShow === 'owned' && !owned) return false;
      if (favOnly && !S.fav.includes(ID(i))) return false;
      if (q && !(owned && (ROWS[i][1] + ' ' + ROWS[i][2] + ' ' + (ROWS[i][7] || '')).toLowerCase().includes(q))) return false;
      return true;
    });
    list.sort((a, b) => (S.fav.includes(ID(b)) - S.fav.includes(ID(a))) || (sort === 'count' ? (S.owned[ID(b)] || 0) - (S.owned[ID(a)] || 0) : a - b));
    const shown = dexMore[tier] || 60;
    html += `<section class="dex-sec t${tier}"><h3><span class="mb">${TIER_NAMES[tier]}</span> ${got} / ${all.length}
      <span class="bar"><i style="width:${got / all.length * 100}%"></i></span><small>${esc(t('missing', { n: all.length - got }))}</small></h3>
      <p class="rule">${esc(tierRule(tier))}</p>
      <div class="grid">${list.slice(0, shown).map(i => miniHTML(i)).join('')}</div>
      ${list.length > shown ? `<button class="pill more" data-tier="${tier}">${esc(t('more'))} (${list.length - shown})</button>` : ''}</section>`;
  }
  $('dex').innerHTML = have || dexShow === 'all' ? html : `<p class="muted center">${esc(t('empty'))}</p>`;
  // Stagger the first cards of each section in.
  $('dex').querySelectorAll('.grid').forEach(g => [...g.children].slice(0, 24).forEach((m, k) => { m.style.animationDelay = k * 18 + 'ms'; }));
}
$('dex').addEventListener('click', e => {
  const more = e.target.closest('.more');
  if (more) { const tier = more.dataset.tier; dexMore[tier] = (dexMore[tier] || 60) + 120; return renderDex(); }
  const m = e.target.closest('.mini');
  if (m && !m.classList.contains('locked')) openViewer(Number(m.dataset.i));
});
document.querySelectorAll('[data-show]').forEach(b => b.onclick = () => {
  dexShow = b.dataset.show;
  document.querySelectorAll('[data-show]').forEach(x => x.setAttribute('aria-pressed', x === b));
  renderDex();
});
['dex-q', 'dex-fav', 'dex-sort'].forEach(id => $(id).addEventListener('input', renderDex));

// ── Card viewer (from collection or 10-pull grid)
function openViewer(i) {
  const id = ID(i), fav = S.fav.includes(id);
  $('viewer').innerHTML = `<div class="viewer-in card-view">${cardHTML(i)}
    <div class="side">${songsHTML(i).replace('class="songs"', 'class="songs in"')}
    <div class="row"><a class="pill main view-ch" href="${esc(ROWS[i][4])}" target="_blank" rel="noopener"><svg class="yt-logo" viewBox="0 0 28 20" width="28" height="20" aria-hidden="true"><rect width="28" height="20" rx="5" fill="#FF0000"/><path d="M11 5.5v9l8-4.5z" fill="#fff"/></svg> ${esc(t('view'))}</a>
    <button class="heart${fav ? ' on' : ''}" aria-pressed="${fav}" aria-label="${esc(t('fav'))}">♥</button>
    <button class="pill share-one">${esc(t('share'))}</button></div>
    <p class="muted">×${S.owned[id] || 0} · <button class="link-plain" data-close>${esc(t('close'))}</button></p></div></div>`;
  $('viewer').hidden = false;
  $('viewer').dataset.i = i;
  tilt($('viewer').querySelector('.card'));
  Sound.play('tap');
}
$('viewer').addEventListener('click', e => {
  if (e.target === $('viewer') || e.target.closest('[data-close]')) { hideOverlay($('viewer')); return; }
  if (e.target.closest('.rules')) return;
  const i = Number($('viewer').dataset.i), id = ID(i);
  if (e.target.closest('.view-ch')) { S.st.views++; checkAch(); save(); return; }
  if (e.target.closest('.share-one')) return share(i);
  const h = e.target.closest('.heart');
  if (h) {
    S.fav = S.fav.includes(id) ? S.fav.filter(x => x !== id) : [...S.fav, id];
    const on = S.fav.includes(id);
    h.classList.toggle('on', on); h.setAttribute('aria-pressed', on);
    Sound.play(on ? 'newChime' : 'tap'); save();
    if (!$('view-dex').hidden) renderDex();
    return;
  }
});

// ── Achievements view
function renderAch() {
  const done = ACH.filter(a => S.ach[a.id]);
  $('ach-stats').textContent = t('achDone', { a: done.length, b: ACH.length, pt: done.reduce((s, a) => s + REWARD[a.r], 0) });
  $('ach').innerHTML = ACH.map(a => {
    const got = S.ach[a.id], hide = a.hidden && !got;
    return `<div class="ach${got ? ' got' : ''}"><span class="medal r-${a.r}">${got ? '★' : '☆'}</span>
      <span><b>${esc(hide ? '???' : t(a.name))}</b><small>${esc(hide ? t('hidden') : t(a.desc))}</small></span>
      <em>${got ? new Date(got).toLocaleDateString(LANG) : '+' + REWARD[a.r] + 'pt'}</em></div>`;
  }).join('');
}

function toast(msg) {
  const el = document.createElement('div');
  el.className = 'toast plain'; el.textContent = msg;
  $('toasts').append(el);
  setTimeout(() => el.classList.add('out'), 1800);
  setTimeout(() => el.remove(), 2300);
}

// ── Wiring
function show(view) {
  document.querySelectorAll('.view').forEach(v => { v.hidden = v.id !== 'view-' + view; });
  document.querySelectorAll('[data-view]').forEach(b => b.toggleAttribute('aria-current', b.dataset.view === view));
  if (view === 'dex') renderDex();
  if (view === 'ach') renderAch();
  Sound.play('tap');
}
document.querySelectorAll('[data-view]').forEach(b => b.onclick = () => show(b.dataset.view));
$('pull1').onclick = () => run();
$('bag-main').onclick = () => run();
$('pull10').onclick = () => run({ n: 10 });
$('pull-pt').onclick = openSheet;
$('pt-chip').onclick = openSheet;
$('sheet-close').onclick = closeSheet;
$('sheet').addEventListener('click', e => { if (e.target === $('sheet')) closeSheet(); });
$('again').onclick = () => { if (last) { Sound.play('tap'); run(last); } };
$('close').onclick = () => { Sound.play('tap'); closeStage(); };
$('share').onclick = () => lastCards[0] && share(lastCards[0].idx);
$('stage-inner').addEventListener('click', e => {
  // Cards in the 10-pull grid are buttons too, so check them before ignoring other buttons and links.
  const f = e.target.closest('.flip');
  if (busy) { if (f || !e.target.closest('button, a')) tapStage(); return; }
  if (f) { if (f.classList.contains('on')) openViewer(Number(f.querySelector('.mini').dataset.i)); return; }
  if (e.target.closest('button, a')) return;
});
$('snd').onclick = () => { Sound.toggle(); Sound.play('tap'); renderHeader(); };
$('fx-btn').onclick = () => { FX = (FX + 1) % 3; try { localStorage.setItem('gacha-fx', FX); } catch {} applyI18n(); Sound.play('tap'); };
$('lang').innerHTML = Object.entries(LANGS).map(([k, v]) => `<option value="${k}">${v}</option>`).join('');
$('lang').value = LANG;
$('lang').onchange = () => { LANG = $('lang').value; try { localStorage.setItem('gacha-lang', LANG); } catch {} applyI18n(); };
$('reset').onclick = () => { if (confirm(t('resetConfirm'))) { try { localStorage.removeItem(SAVE_KEY); } catch {} location.reload(); } };
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') { if (!$('viewer').hidden) hideOverlay($('viewer')); else if (!$('sheet').hidden) closeSheet(); else if (!$('stage').hidden) closeStage(); }
  if ((e.key === ' ' || e.key === 'Enter') && busy) { e.preventDefault(); tapStage(); }
});
document.addEventListener('pointerdown', () => Sound.unlock(), { once: true });

$('rules-btn').onclick = openRules;

// Agreement to the privacy policy and YouTube ToS before the first pull (YouTube API Services policy).
const CONSENT_KEY = 'gacha-consent-v1';
const consented = () => { try { return !!localStorage.getItem(CONSENT_KEY); } catch { return false; } };
$('consent').hidden = consented();
$('consent-ok').onclick = () => { try { localStorage.setItem(CONSENT_KEY, new Date().toISOString()); } catch {} $('consent').hidden = true; Sound.play('tap'); };

// no-cache: revalidate so a rebuilt pool shows up without a hard refresh.
const getJSON = url => fetch(url, { cache: 'no-cache' }).then(r => { if (!r.ok) throw new Error(`${url} ${r.status}`); return r.json(); });
applyI18n();
// Load every pack's rules and data. A pack whose data is not built yet shows as "coming soon".
async function loadPack(id) {
  const theme = await getJSON(`themes/${id}.json`);
  PACKS[id] = { theme };
  try {
    const { meta, rows } = await getJSON(theme.data);
    const tier = rows.map(r => r[8]), byTier = [[], [], [], [], [], [], []], index = {};
    rows.forEach((r, i) => { byTier[tier[i]].push(i); index[r[0]] = i; });
    console.assert(byTier.slice(0, 6).every(b => b.length), `pack ${id}: every tier needs at least one card`);
    Object.assign(PACKS[id], { meta, rows, tier, byTier, index });
  } catch { PACKS[id].missing = true; }
}
applyI18n();
loadPack('vocaloid').then(async () => {
  if (PACKS.vocaloid.missing) throw new Error('data/vocaloid.json');
  await Promise.all(PACK_IDS.filter(id => id !== 'vocaloid').map(id => loadPack(id).catch(() => {})));
  S.packs = S.packs.filter(id => PACKS[id]);
  const ok = id => S.packs.includes(id) && PACKS[id]?.rows;
  const demoOk = id => new URLSearchParams(location.search).has('demo') && PACKS[id]?.rows; // ?demo may preview a locked pack
  usePack(ok(START_PACK) || demoOk(START_PACK) ? START_PACK : ok(S.pack) ? S.pack : 'vocaloid');
  applyI18n();
  renderMarquee();
  checkAch();
  // ?card=<pack>-<number> opens that card's details (shareable link; viewing only, grants nothing).
  const deep = (new URLSearchParams(location.search).get('card') || '').match(/^([\w]+)-(\d+)$/);
  if (deep && PACKS[deep[1]]?.rows?.[deep[2] - 1]) {
    if (THEME.id !== deep[1]) { usePack(deep[1]); applyI18n(); renderMarquee(); }
    openViewer(Number(deep[2]) - 1);
  }
}).catch(e => { $('lead').textContent = t('loadErr') + ` (${e.message})`; });

// ── Cheat panel to try every effect and sound. Open with the ` key (left of 1) or Ctrl+Alt+D, or with ?demo.
// Preview only: never grants cards, spends points or touches the save.
function openCheat() {
  const existing = document.querySelector('.demo');
  if (existing) { existing.hidden = !existing.hidden; return; }
  let dTier = 6, dFc = null, dIdx = 0, raysOn = false, dGoat = null;
  const randomOf = tier => { const b = BY_TIER[tier].length ? BY_TIER[tier] : BY_TIER[5]; return b[Math.floor(Math.random() * b.length)]; };
  const pickIdx = () => (dTier === 6 && dGoat != null ? dGoat : randomOf(dTier));
  const stageUp = (fresh = false) => {
    if ($('stage').hidden || fresh) {
      resetStage(); $('stage').hidden = false; document.body.classList.add('noscroll');
      $('hint').hidden = true; $('stage-actions').hidden = false; $('again').hidden = true; $('share').hidden = true;
    }
  };
  const guard = fn => async () => { if (busy || !ROWS.length) return; busy = true; try { await fn(); } finally { busy = false; } };
  const ACTIONS = [
    ['Chuỗi đầy đủ', [
      ['▶ Rút 1 (bậc / GOAT đang chọn)', guard(async () => { stageUp(true); stageStart = performance.now(); const idx = pickIdx(); await showSingle({ idx, tier: TIER[idx], isNew: true, fav: false }, { preview: true }); })],
      ['▶ Rút 1 bản trùng (bản ngắn)', guard(async () => { stageUp(true); stageStart = performance.now(); const idx = pickIdx(); await showSingle({ idx, tier: TIER[idx], isNew: false, fav: false }, { preview: true }); })],
      ['▶ Rút 10 (ngẫu nhiên)', guard(async () => {
        stageUp(true); stageStart = performance.now(); flipAll = false;
        const fx = FX; FX = 0;
        try { await showTen(Array.from({ length: 10 }, () => { const idx = draw(); return { idx, tier: TIER[idx], isNew: Math.random() < 0.5 }; }), { preview: true }); }
        finally { FX = fx; }
      })],
    ]],
    ['Từng bước (bấm lần lượt)', [
      ['1. Bao bay vào', guard(async () => { stageUp(true); await STEP.enter(); })],
      ['2. Rung + ánh sáng', guard(async () => { stageUp(); if ($('bag-wrap').classList.contains('gone')) stageUp(true); await STEP.charge(dTier); $('bag-wrap').classList.remove('charging'); })],
      ['3. Xé bao', guard(async () => { stageUp(); await STEP.tear(); })],
      ['4. Thẻ trồi ra', guard(async () => { stageUp(); dIdx = pickIdx(); dFc = await STEP.rise(dIdx, { isNew: true }); })],
      ['5. Màn GOAT / chữ bậc', guard(async () => { if (!dFc) return; if (TIER[dIdx] === 6) await STEP.goat(dFc, dIdx); else await STEP.slam(TIER[dIdx], dFc); })],
      ['6. Lật thẻ', guard(async () => { if (!dFc) return; await STEP.flip(dFc, TIER[dIdx]); $('reveal').querySelector('.songs')?.classList.add('in'); })],
      ['7. Va chạm', () => { stageUp(); STEP.impact(TIER[dIdx] ?? dTier, dFc?.querySelector('.card')); if (TIER[dIdx] >= 5) { sayGreeting(dIdx); tributeClip(dIdx); } }],
    ]],
    ['Hiệu ứng lẻ', [
      ['Rung thẻ hiếm (bật/tắt)', () => dFc?.classList.toggle('charged')],
      ['Rung màn hình', () => { stageUp(); shake(Math.min(dTier, 5)); }],
      ['Chớp sáng', () => { stageUp(); if (RM) toast('Máy đang bật "giảm chuyển động" nên chớp sáng bị tắt'); flash(); }],
      ['Pháo giấy', () => { stageUp(); confetti(CONFETTI[dTier] || 40, CONF_COLORS[dTier].length ? CONF_COLORS[dTier] : CONF_COLORS[5]); }],
      ['Tia sáng (bật/tắt)', () => { stageUp(); raysOn = !raysOn; $('rays').style.setProperty('--g', GLOW[dTier]); $('rays').className = raysOn ? `rays on${dTier === 5 ? ' rainbow' : dTier === 6 ? ' gold' : ''}` : 'rays'; }],
      ['Nổ ánh sáng', () => { stageUp(); burst(Math.max(2, dTier), dFc || $('bag-wrap')); }],
      ['Lấp lánh ✦', () => { stageUp(); sparkles(Math.max(2, dTier), dFc || $('bag'), 16); }],
      ['Đóng sân khấu', () => { busy = false; dFc = null; raysOn = false; $('again').hidden = false; closeStage(); }],
    ]],
    ['Âm thanh', ['goatIntro', 'memoriam', 'roll', 'braam', 'hit', 'riser', 'tear', 'rise', 'slam', 'flip', 'whoosh', 'promo', 'newChime', 'coin', 'achieve', 'unlock']
      .map(n => [n, () => { Sound.unlock(); if (n === 'riser') { Sound.play('riser', CHARGE[dTier] / 1000, Math.min(dTier, 5)); setTimeout(() => Sound.play('riserStop'), CHARGE[dTier]); } else Sound.play(n, n === 'promo' ? Math.max(1, Math.min(dTier, 5)) : n === 'hit' ? dTier : n === 'roll' ? 0.6 : undefined); }])],
  ];
  const panel = document.createElement('aside');
  panel.className = 'demo';
  document.body.append(panel);
  const render = () => {
    const goats = BY_TIER[6].map(i => `<button data-goat="${i}" aria-pressed="${dGoat === i}">${esc(ROWS[i][1])}${ROWS[i][11]?.died ? ' ✝' : ''}</button>`).join('');
    panel.innerHTML = `<button class="demo-head" aria-expanded="true">🎛 Cheat · thử hiệu ứng <small>(phím \` để ẩn/hiện)</small></button><div class="demo-body">
      <h5>Pack</h5><div class="demo-btns">${PACK_IDS.filter(id => PACKS[id]?.rows).map(id => `<button data-pack="${id}" aria-pressed="${THEME.id === id}">${esc(PACKS[id].theme.short)}</button>`).join('')}</div>
      <h5>Bậc</h5><div class="demo-tiers">${TIER_NAMES.map((x, i) => `<button class="mb t${i}" data-tier="${i}" aria-pressed="${i === dTier}">${x}</button>`).join('')}</div>
      ${goats ? `<h5>Chọn GOAT</h5><div class="demo-btns"><button data-goat="" aria-pressed="${dGoat == null}">Ngẫu nhiên</button>${goats}</div>` : '<p class="demo-note">Pack này chưa có GOAT.</p>'}
      ${ACTIONS.map(([h, list], s) => `<h5>${h}</h5><div class="demo-btns">${list.map(([label], k) => `<button data-a="${s}:${k}">${label}</button>`).join('')}</div>`).join('')}
      <p class="demo-note">Chỉ để xem: không cộng thẻ, không đổi điểm.${RM ? ' Máy đang bật "giảm chuyển động": rung màn hình và chớp sáng bị tắt.' : ''}</p></div>`;
  };
  render();
  panel.addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('demo-head')) { const open = panel.classList.toggle('closed'); b.setAttribute('aria-expanded', !open); return; }
    if (b.dataset.pack) { // unlocked: a normal switch; locked: preview only (real pulls are blocked in run())
      if (busy) return;
      if (S.packs.includes(b.dataset.pack)) switchPack(b.dataset.pack); else { usePack(b.dataset.pack); applyI18n(); renderMarquee(); }
      dGoat = null; dFc = null; return render();
    }
    if (b.dataset.tier) { dTier = Number(b.dataset.tier); return render(); }
    if ('goat' in b.dataset) { dGoat = b.dataset.goat === '' ? null : Number(b.dataset.goat); dTier = 6; return render(); }
    const [s, k] = b.dataset.a.split(':').map(Number);
    ACTIONS[s][1][k][1]();
  });
}
document.addEventListener('keydown', e => {
  if (e.target.closest?.('input, textarea, select')) return;
  if ((e.key === '`' && !e.ctrlKey && !e.altKey && !e.metaKey) || (e.ctrlKey && e.altKey && e.key.toLowerCase() === 'd')) {
    if (!ROWS.length) return;
    e.preventDefault();
    openCheat();
  }
});
if (new URLSearchParams(location.search).has('demo')) {
  const tryOpen = () => (ROWS.length ? openCheat() : setTimeout(tryOpen, 300));
  tryOpen();
}
