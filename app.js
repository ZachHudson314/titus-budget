'use strict';
{
/* ---------- helpers ---------- */
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const sum = (a, f = x => x) => a.reduce((t, x) => t + f(x), 0);
const p2 = n => String(n).padStart(2, '0');
const ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const today = () => ymd(new Date());
const mon = d => d.slice(0, 7);
const addM = (m, n) => { const [y, k] = m.split('-').map(Number); return ymd(new Date(y, k - 1 + n, 1)).slice(0, 7); };
const lastDay = m => { const [y, k] = m.split('-').map(Number); return new Date(y, k, 0).getDate(); };
const toDate = d => { const [y, k, j] = d.split('-').map(Number); return new Date(y, k - 1, j || 1); };
const mName = (m, o = { month: 'long' }) => toDate(m + '-01').toLocaleDateString('en-US', o);
const dName = d => d === today() ? 'Today' : toDate(d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
// Money is stored in whole cents.
const usd = c => (c < 0 ? '-' : '') + '$' + (Math.abs(c) / 100).toLocaleString('en-US', c % 100 ? { minimumFractionDigits: 2 } : {});
const val = c => c ? (c / 100).toFixed(c % 100 ? 2 : 0) : '';
const cents = s => { s = String(s ?? '').replace(/[$,\s]/g, ''); return s === '' ? 0 : /^(\d+\.?\d{0,2}|\.\d{1,2})$/.test(s) && +s < 1e7 ? Math.round(+s * 100) : NaN; };

/* ---------- state ---------- */
const KEY = 'titus-budget', VERSION = 5;
let mem = null, saveFailed = false;
const blank = () => ({ v: 1, ready: false, step: 0, sample: false, cur: mon(today()), first: mon(today()),
  cats: [['Giving', true], ['Food and eating out'], ['Gas and car'], ['School and books']].map(([name, giving]) => ({ id: uid(), name, target: 0, giving: !!giving })),
  goals: [], savings: 0, draw: 0, tx: [], moves: [], A: {}, rec: [], closed: {}, review: null, weeks: [], ms: {}, last: {} });
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } };
let S = read() || blank();
const save = () => { milestones(); try { localStorage.setItem(KEY, JSON.stringify(S)); saveFailed = false; } catch { saveFailed = true; } };

/* ---------- budget math ----------
   Ready to assign = money in - spending in finished months - money sent to goals - this month's assignments.
   Finished months settle themselves: leftovers have moved to a goal, and any net overspending lowers Ready to assign. */
const cats = () => S.cats.filter(c => !c.gone);
const goals = () => S.goals.filter(g => !g.gone);
const star = () => goals().find(g => g.star);
const cat = id => S.cats.find(c => c.id === id);
const goal = id => S.goals.find(g => g.id === id);
const saved = g => g.start + sum(S.moves.filter(m => m.goal === g.id), m => m.amt);
const assigned = (m, id) => S.A[m]?.[id] || 0;
const spends = m => S.tx.filter(t => t.type === 'spend' && (!m || mon(t.date) === m));
const spent = (m, id) => sum(spends(m).filter(t => t.cat === id), t => t.amt);
const totalA = m => sum(Object.values(S.A[m] || {}));
const totalS = m => sum(spends(m), t => t.amt);
const pool = () => sum(S.tx, t => t.type !== 'spend' ? t.amt : mon(t.date) < S.cur ? -t.amt : 0) - sum(S.moves, m => m.amt) - totalA(S.cur);
const left = () => totalA(S.cur) - totalS(S.cur);
const savingsNow = () => S.savings - sum(S.tx.filter(t => t.type === 'draw'), t => t.amt);
const drawn = m => sum(S.tx.filter(t => t.type === 'draw' && mon(t.date) === m), t => t.amt);

function suggest(p) {
  const need = cats().map(c => Math.max(0, c.target - assigned(S.cur, c.id))), N = sum(need), out = { goal: 0 };
  p = Math.max(0, p);
  if (p >= N) {
    cats().forEach((c, i) => out[c.id] = need[i]);
    const g = star(); if (g) out.goal = Math.min(p - N, Math.max(0, g.target - saved(g)));
  } else {
    let rest = p;
    cats().forEach((c, i) => { const v = Math.floor(p * need[i] / N / 100) * 100; out[c.id] = v; rest -= v; });
    cats().map((c, i) => [c, i]).sort((a, b) => need[b[1]] - need[a[1]]).forEach(([c, i]) => { const v = Math.min(rest, need[i] - out[c.id]); out[c.id] += v; rest -= v; });
  }
  return out;
}

/* ---------- time passing ---------- */
function addRepeats(m, upTo) {
  const added = [];
  for (const r of S.rec) while (r.next <= m) {
    const date = `${r.next}-${p2(Math.min(r.day, lastDay(r.next)))}`;
    if (date > upTo) break;
    if (r.type === 'in' || !cat(r.cat)?.gone) { S.tx.push({ id: uid(), type: r.type, amt: r.amt, cat: r.cat, need: r.need, src: r.src, name: r.name, date }); added.push(r); }
    r.next = addM(r.next, 1);
  }
  return added;
}
function closeMonth() {
  const m = S.cur, net = left();
  S.cur = addM(m, 1);
  const g = star(), c = { net, sweep: 0 };
  if (g) {
    const amt = Math.min(net, g.target - saved(g), pool());
    if (amt > 0) { S.moves.push({ id: uid(), goal: g.id, amt, date: `${m}-${p2(lastDay(m))}`, why: 'left' }); c.sweep = amt; c.goal = g.name; }
  }
  S.closed[m] = c;
  if (totalS(m) || totalA(m)) S.review = m;
}
function catchUp() {
  if (!S.ready) return;
  const now = mon(today()); let added = [];
  while (S.cur < now) { added.push(...addRepeats(S.cur, `${S.cur}-31`)); closeMonth(); }
  added.push(...addRepeats(S.cur, today()));
  const w = week(new Date()); if (!S.weeks.includes(w)) S.weeks.push(w);
  save();
  if (added.length) toast(added.length === 1 ? `Added ${added[0].name} automatically` : `Added ${added.length} repeating items`);
}
const week = d => ymd(new Date(d.getFullYear(), d.getMonth(), d.getDate() - d.getDay()));
function streak() { let n = 0, d = new Date(); while (S.weeks.includes(week(d))) { n++; d = new Date(d.getFullYear(), d.getMonth(), d.getDate() - 7); } return n; }

const MS = [
  ['log', 'Logged your first purchase', () => spends().length > 0],
  ['zero', 'Gave every dollar a job', () => totalA(S.cur) > 0 && pool() === 0],
  ['give', 'Gave for the first time', () => spends().some(t => cat(t.cat)?.giving)],
  ['wk4', 'Checked in 4 weeks in a row', () => streak() >= 4],
  ['wk12', 'Checked in 12 weeks in a row', () => streak() >= 12],
  ['under', 'Finished a month with nothing over', () => Object.keys(S.closed).some(m => totalS(m) && S.cats.every(c => spent(m, c.id) <= assigned(m, c.id)))],
  ['q', 'A quarter of the way to a goal', () => S.goals.some(g => g.target && saved(g) >= g.target / 4)],
  ['half', 'Halfway to a goal', () => S.goals.some(g => g.target && saved(g) >= g.target / 2)],
  ['goal', 'Reached a savings goal', () => S.goals.some(g => g.target && saved(g) >= g.target)],
  ['m3', 'Budgeted for 3 full months', () => Object.keys(S.closed).length >= 3]
];
function milestones() {
  if (!S.ready) return;
  const got = MS.filter(([id, , f]) => !S.ms[id] && f());
  got.forEach(([id]) => S.ms[id] = today());
  if (got.length && !S.sample) setTimeout(() => toast('Milestone: ' + got.at(-1)[1]), 900);
}

/* ---------- pieces ---------- */
const ic = (d, n = 24) => `<svg width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const I = { home: 'M4 11l8-7 8 7v9H4z', budget: 'M4 6h16M4 12h11M4 18h7', add: 'M12 5v14M5 12h14', goals: 'M6 21V4h12l-3 4 3 4H6', back: 'M4 20V11M10 20V4M16 20v-6M21 20H3', gear: 'M4 7h9M18 7h2M4 17h2M11 17h9M15.5 4.5v5M8.5 14.500v5', x: 'M6 6l12 12M18 6L6 18', prev: 'M15 5l-7 7 7 7' };
Object.assign(I, { repeat: 'M4 12V9a3 3 0 0 1 3-3h12l-3-3M20 12v3a3 3 0 0 1-3 3H5l3 3', pie: 'M12 3a9 9 0 1 0 9 9h-9zM16 3.5A9 9 0 0 1 20.500 8H16z' });
// Each category gets an icon from its name and keeps one colour.
const CI = [[/giv|tith|church|donat|mission/i, 'M12 20s-7.500-4.600-7.500-10A4.200 4.200 0 0 1 12 7.500 4.200 4.200 0 0 1 19.500 10c0 5.400-7.500 10-7.500 10z'], [/food|eat|grocer|coffee|restaurant|dining/i, 'M7 3v7a2 2 0 0 0 2 0V3M8 11v10M5 3v5a3 3 0 0 0 6 0V3M17 21V3c-3 1-3 7-3 10h3'],
  [/gas|car|fuel|transport|bus/i, 'M4 16v-4l2-5h12l2 5v4zM4 12h16M7 16v2M17 16v2'], [/school|book|class|tuition|college/i, 'M12 6C9 4 6 4 3 5v14c3-1 6-1 9 1 3-2 6-2 9-1V5c-3-1-6-1-9 1zM12 6v14'], [/phone|bill|subscri|internet|utilit/i, 'M7 3h10v18H7zM11 18h2'],
  [/fun|movie|game|music|entertain/i, 'M9 18V6l10-2v12M9 18a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0zM19 16a2.500 2.500 0 1 1-5 0 2.500 2.500 0 0 1 5 0z'], [/home|rent|hous|dorm/i, 'M4 11l8-7 8 7v9H4z'], [/cloth|shop/i, 'M5 8h14l-1 12H6zM9 8a3 3 0 0 1 6 0'], [/health|doctor|gym|fit/i, 'M12 5v14M5 12h14']];
const TAG = 'M4 4h8l8 8-8 8-8-8zM8 8h.01';
const color = id => { const i = S.cats.findIndex(c => c.id === id); return i < 0 ? 'var(--dim)' : `var(--c${i % 8 + 1})`; };
const badge = (d, c) => `<span class="badge" style="--c:${c}">${ic(d, 20)}</span>`;
const cBadge = id => badge((CI.find(([x]) => x.test(cat(id)?.name || '')) || [0, TAG])[1], color(id));
const tBadge = t => t.type === 'spend' ? cBadge(t.cat) : t.type === 'move' ? badge(I.goals, 'var(--accent)') : badge('M12 20V5M6 11l6-6 6 6', 'var(--good)');
const recDate = r => `${r.next}-${p2(Math.min(r.day, lastDay(r.next)))}`;
const inDays = d => { const n = Math.round((toDate(d) - toDate(today())) / 864e5); return n <= 0 ? 'Today' : n === 1 ? 'Tomorrow' : `In ${n} days`; };
const upcoming = () => S.rec.map(r => ({ ...r, date: recDate(r) })).sort((a, b) => a.date < b.date ? -1 : 1);
const cum = (m, d) => sum(spends(m).filter(t => +t.date.slice(8) <= d), t => t.amt);
const bar = (a, b, over, c) => `<div class="bar${over ? ' over' : ''}"><i style="${c && !over ? `background:${c};` : ''}width:${b > 0 ? Math.min(100, Math.max(0, a / b * 100)) : a > 0 ? 100 : 0}%"></i></div>`;
const money = (id, v = 0, label = '', xl = '') => `<div class="money ${xl}"><input type="text" inputmode="decimal" autocomplete="off" id="${id}" value="${val(v)}" placeholder="0" ${label ? `aria-label="${esc(label)}"` : ''}></div>`;
const verse = v => `<p class="verse">“${v[1].replace(/[,;]$/, '')}”<cite>${v[0]}</cite></p>`;
const row = (a, b, cls = '') => `<div class="row ${cls}"><span>${a}</span><span class="num">${b}</span></div>`;
const top = (t, x = '') => `<div class="head row">${t === 'Goals' ? `<button class="icon" style="margin-left:-12px" data-a="tab" data-v="home" aria-label="Back to dashboard">${ic(I.prev)}</button>` : ''}<h1 class="grow">${t}</h1>${x}</div>`;
const chips = (name, list, on) => `<div class="chips" data-group="${name}">${list.map(([v, t, s]) => `<button type="button" data-a="pick" data-v="${esc(v)}" aria-pressed="${v === on}">${esc(t)}${s ? `<small>${s}</small>` : ''}</button>`).join('')}</div>`;
const picked = n => $(`[data-group=${n}] [aria-pressed=true]`)?.dataset.v;

let tab = 'home', view = 'break', vm = null, trendCat = '', q = '', tipN = 0, timer;
function toast(msg, undo) {
  const t = $('#toast'); t.innerHTML = `<span>${esc(msg)}</span>${undo ? '<button class="lnk" data-a="undo">Undo</button>' : ''}`;
  toast.undo = undo; t.classList.add('on'); clearTimeout(timer); timer = setTimeout(() => t.classList.remove('on'), 5000);
}
const sheet = html => { const d = $('#sheet'); d.innerHTML = html; d.scrollTop = 0; if (!d.open) d.showModal(); };
const close = () => $('#sheet').open && $('#sheet').close();
const form = (title, body, btn, act, data = '') => `<form data-f="${act}" ${data} novalidate><div class="row"><h2>${title}</h2><button type="button" class="icon" data-a="close" aria-label="Close">${ic(I.x)}</button></div>${body}<div class="foot"><p class="err" id="err" role="alert"></p><button class="btn w">${btn}</button></div></form>`;
const err = m => { const e = $('#err'); if (e) e.textContent = m; return false; };

/* ---------- screens ---------- */
function tip() {
  const special = totalA(S.cur) === 0 && pool() <= 0 ? TIPS.empty : pool() > 0 ? TIPS.pool
    : cats().some(c => spent(S.cur, c.id) > assigned(S.cur, c.id)) ? TIPS.over
    : S.draw && savingsNow() < S.draw * 3 && savingsNow() > 0 ? TIPS.runway : null;
  const n = Math.floor(toDate(today()) / 864e5) + tipN;
  return special && !tipN ? special : DAILY[n % DAILY.length];
}
function runway() {
  const b = savingsNow(); if (!S.draw || b <= 0) return '';
  const n = Math.floor(b / S.draw);
  return n < 1 ? 'Less than one month at your current draw' : `Lasts about ${n} more month${n > 1 ? 's' : ''} at ${usd(S.draw)} a month`;
}
const quickCard = () => `<button class="card row" data-a="quick">${badge('M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.500 2.500M15.500 15.500L18 18M18 6l-2.500 2.500M8.500 15.500L6 18', 'var(--c4)')}<span class="grow"><b>Suggest a budget</b><br><span class="sm dim">Targets based on last month’s totals</span></span><span class="lnk">Open</span></button>`;
const SCREENS = {
  home() {
    const l = left(), a = totalA(S.cur), s = totalS(S.cur), p = pool(), g = star(), n = lastDay(S.cur), now = mon(today()) === S.cur ? +today().slice(8) : 1, days = n - now + 1, t = tip(), k = streak();
    const toDraw = Math.min(S.draw - drawn(S.cur), savingsNow()), up = upcoming().filter(r => r.type === 'spend').slice(0, 3), gs = sum(goals(), saved), cash = p + l;
    const recent = [...S.tx].sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1).slice(0, 5);
    const more = (v, t = 'See all') => `<button class="lnk" data-a="tab" data-v="${v}">${t}</button>`;
    return `<div class="head row"><h1>Dashboard</h1><button class="icon" data-a="settings" aria-label="Settings">${ic(I.gear)}</button></div>
      ${p > 0 ? `<div class="pool row"><span><b>${usd(p)}</b><br>ready to assign</span><button class="btn" data-a="assign">Assign it</button></div>`
        : p < 0 ? `<div class="pool row"><span><b>${usd(-p)}</b><br>${a ? 'assigned that you don’t have' : 'overspent last month. New money covers this first.'}</span>${a ? '<button class="btn" data-a="tab" data-v="budget">Fix it</button>' : ''}</div>` : ''}
      <section><p class="dim">Left to spend in ${mName(S.cur)}</p><p class="amt num ${l < 0 ? 'red' : ''}">${usd(l)}</p>
        <p class="dim">${l > 0 ? `${l / days < 100 ? 'Less than $1' : 'About ' + usd(Math.floor(l / days / 100) * 100)} a day for ${days} more day${days > 1 ? 's' : ''}` : l < 0 ? 'You have spent more than you assigned this month' : a ? 'Everything assigned has been spent' : 'Assign money to start the month'}</p>
        ${a ? `<div style="margin-top:16px">${bar(s, a, s > a)}</div><div class="row sm" style="margin-top:8px"><span>${usd(s)} spent</span><span class="dim">${usd(a)} assigned</span></div>` : ''}</section>
      ${quickCard()}
      <section>${spendCard(now)}</section>
      <section><div class="row"><h2>Savings goal</h2>${more('goals', g ? 'All goals' : 'Goals')}</div>${g ? `<button class="li" style="padding:10px 0 0" data-a="goal" data-v="${g.id}"><div class="row"><b>${esc(g.name)}</b><span class="num">${g.target ? Math.min(100, Math.floor(saved(g) / g.target * 100)) : 0}%</span></div>${bar(saved(g), g.target)}<span class="sm dim">${usd(saved(g))} of ${usd(g.target)}</span></button>` : `<p class="dim" style="margin:4px 0 12px">Leftover money goes to your starred goal at month’s end.</p><button class="btn alt" data-a="goal">Add a goal</button>`}</section>
      <section><div class="row"><h2>Upcoming bills</h2>${more('rec')}</div>${up.map(recRow).join('') || '<p class="dim" style="margin:4px 0 12px">Add phone plans, subscriptions and other monthly bills to see them before they’re due.</p><button class="btn alt" data-a="rec">Add a bill</button>'}</section>
      <section><div class="row"><h2>Your money</h2><b class="num" style="font-size:20px">${usd(cash + savingsNow() + gs)}</b></div>
        <div class="li row" style="display:flex">${badge('M4 7h16v11H4zM4 11h16', 'var(--c1)')}<span class="grow"><b>To spend</b><br><span class="sm dim">Checking and cash</span></span><span class="num">${usd(cash)}</span></div>
        <div class="li row" style="display:flex">${badge('M5 10l7-6 7 6M6 10v8M10 10v8M14 10v8M18 10v8M4 20h16', 'var(--c3)')}<span class="grow"><b>Savings</b>${runway() ? `<br><span class="sm dim">${runway()}</span>` : ''}</span><span class="num">${usd(savingsNow())}</span></div>
        <div class="li row" style="display:flex">${badge(I.goals, 'var(--c7)')}<span class="grow"><b>Goals</b></span><span class="num">${usd(gs)}</span></div>
        ${S.savings ? `<button class="btn alt w" data-a="draw">${toDraw > 0 ? `Move ${usd(toDraw)} from savings for ${mName(S.cur)}` : 'Move savings'}</button>` : ''}</section>
      <section><div class="row"><h2>Recent transactions</h2>${more('hist')}</div>${recent.map(t => txRow({ ...t, n: txName(t), sub: dName(t.date) })).join('') || '<p class="dim">Tap the plus button to add your first one.</p>'}</section>
      <section><h2>${t[0]}</h2><p style="margin-top:6px">${t[1]}</p>${verse(t[2])}<button class="lnk" data-a="tip">Next tip</button></section>
      <section><button class="li row" style="display:flex;padding:0" data-a="ms"><span><b>${k} week${k === 1 ? '' : 's'} in a row</b><br><span class="dim sm">${Object.keys(S.ms).length} of ${MS.length} milestones reached</span></span><span class="lnk">See all</span></button></section>`;
  },
  rec() {
    const all = upcoming(), sp = all.filter(r => r.type === 'spend'), T = sum(sp, r => r.amt), m = S.cur, off = toDate(m + '-01').getDay(), n = lastDay(m);
    const due = {}; S.rec.forEach(r => (due[Math.min(r.day, n)] ??= []).push(r));
    const cells = Array.from({ length: off + n }, (_, i) => { const d = i - off + 1; if (d < 1) return '<span></span>'; const x = due[d] || []; return `<span class="${`${m}-${p2(d)}` === today() ? 'now' : ''}" ${x.length ? `aria-label="${d}: ${esc(x.map(r => r.name).join(', '))}"` : ''}>${d}<i>${x.slice(0, 3).map(r => `<u style="background:${r.type === 'in' ? 'var(--good)' : color(r.cat)}"></u>`).join('')}</i></span>`; }).join('');
    const inn = all.filter(r => r.type === 'in');
    return top('Recurring', '<button class="lnk" data-a="rec">Add bill</button>') +
      `<section><p class="dim">Bills each month</p><p class="amt num">${usd(T)}</p><p class="dim">${sp.length ? `${sp.length} bill${sp.length > 1 ? 's' : ''}, ${usd(T * 12)} a year` : 'No bills yet'}</p></section>
      <section><h2>${mName(m, { month: 'long', year: 'numeric' })}</h2><div class="cal"><b>S</b><b>M</b><b>T</b><b>W</b><b>T</b><b>F</b><b>S</b>${cells}</div></section>
      <section><h2>Coming up</h2>${sp.map(recRow).join('') || '<p class="dim" style="margin:6px 0 12px">Add a bill once. It shows here before it’s due and logs itself on the day.</p><button class="btn alt" data-a="rec">Add a bill</button>'}</section>
      ${inn.length ? `<section><h2>Money coming in</h2>${inn.map(recRow).join('')}</section>` : ''}`;
  },
  budget() {
    const p = pool();
    return top('Budget', `<button class="lnk" data-a="cat">Add category</button>`) +
      `<div class="pool row"><span><b>${usd(p)}</b><br>${p < 0 ? totalA(S.cur) ? 'more assigned than you have. Lower a category below.' : 'overspent last month. New money covers this first.' : p ? 'ready to assign' : 'Every dollar has a job'}</span>${p > 0 ? '<button class="btn" data-a="assign">Assign it</button>' : ''}</div>
      ${quickCard()}
      <section style="padding-block:4px">${cats().map(c => { const a = assigned(S.cur, c.id), s = spent(S.cur, c.id), o = s > a;
        return `<button class="li row" style="display:flex" data-a="cat" data-v="${c.id}">${cBadge(c.id)}<span class="grow"><span class="row"><b>${esc(c.name)}</b><span class="num ${o ? 'red' : ''}">${o ? usd(s - a) + ' over' : usd(a - s) + ' left'}</span></span>${bar(s, a, o, color(c.id))}<span class="sm dim">${usd(s)} of ${usd(a)}${c.target && c.target !== a ? `, target ${usd(c.target)}` : ''}</span></span></button>`; }).join('') || '<p class="dim">Add a category to start.</p>'}</section>
      <button class="card row" data-a="tab" data-v="goals">${badge(I.goals, 'var(--c7)')}<span class="grow"><b>Savings goals</b><br><span class="sm dim">${usd(sum(goals(), saved))} saved</span></span><span class="lnk">Open</span></button>`;
  },
  goals() {
    return top('Goals', `<button class="lnk" data-a="goal">Add goal</button>`) +
      `<section style="padding-block:4px">${goals().map(g => `<button class="li" data-a="goal" data-v="${g.id}"><div class="row"><b>${esc(g.name)}</b><span class="num">${usd(saved(g))}</span></div>${bar(saved(g), g.target)}<span class="sm dim">${saved(g) >= g.target ? 'Reached' : usd(g.target - saved(g)) + ' to go'} of ${usd(g.target)}${g.star ? '. Starred: gets leftover money' : ''}</span></button>`).join('') || '<p class="dim">Name something worth saving for and add the amount you need.</p>'}</section>
      <section><h2>Why save</h2><p style="margin-top:6px">Saving a little each month means a big purchase never has to become a debt.</p>${verse(V.lender)}</section>`;
  },
  back() {
    vm = vm && vm >= S.first && vm <= S.cur ? vm : S.cur;
    const pick = `<div class="row" style="margin:14px 0"><button class="icon" data-a="mon" data-v="-1" aria-label="Previous month" ${vm <= S.first ? 'disabled style="opacity:.25"' : ''}>${ic(I.prev)}</button><h2 style="text-align:center">${mName(vm, { month: 'long', year: 'numeric' })}</h2><button class="icon rot" data-a="mon" data-v="1" aria-label="Next month" ${vm >= S.cur ? 'disabled style="opacity:.25"' : ''}>${ic(I.prev)}</button></div>`;
    return top('Spending') + `<section><div class="seg">${[['break', 'Categories'], ['trend', 'Trend'], ['table', 'Table'], ['hist', 'History']].map(([v, t]) => `<button data-a="view" data-v="${v}" aria-pressed="${v === view}">${t}</button>`).join('')}</div>${view === 'break' || view === 'table' ? pick : ''}${VIEWS[view]()}</section>`;
  }
};
const VIEWS = {
  break() {
    const T = totalS(vm), rows = S.cats.map(c => [c, spent(vm, c.id)]).filter(r => r[1]).sort((a, b) => b[1] - a[1]);
    if (!T) return `<p class="dim">No spending logged in ${mName(vm)}.</p>`;
    const nn = sum(spends(vm).filter(t => t.need === 'need'), t => t.amt), w = sum(spends(vm).filter(t => t.need === 'want'), t => t.amt);
    return `${donut(rows, T)}
      ${rows.map(([c, s]) => `<div class="li row" style="display:flex">${cBadge(c.id)}<span class="grow"><b>${esc(c.name)}</b><br><span class="sm dim">${Math.round(s / T * 100)}% of spending</span></span><span class="num">${usd(s)}</span></div>`).join('')}
      ${nn + w ? `<h2 style="margin-top:20px">Needs and wants</h2><div class="split">${nn ? `<i style="flex:${nn}"></i>` : ''}${nn ? '' : '<i hidden></i>'}${w ? `<i style="flex:${w}"></i>` : ''}</div>${row(`Needs, ${Math.round(nn / (nn + w) * 100)}%`, usd(nn))}${row(`Wants, ${100 - Math.round(nn / (nn + w) * 100)}%`, usd(w))}` : ''}
      ${S.closed[vm] ? `<button class="btn alt w" style="margin-top:20px" data-a="review" data-v="${vm}">Open the ${mName(vm)} review</button>` : ''}`;
  },
  trend() {
    let m = addM(S.cur, -5); if (m < S.first) m = S.first;
    const ms = []; for (; m <= S.cur; m = addM(m, 1)) ms.push(m);
    const v = ms.map(m => trendCat ? spent(m, trendCat) : totalS(m)), M = Math.max(...v, 1);
    return `<label for="tc">Show</label><select id="tc"><option value="">All spending</option>${S.cats.map(c => `<option value="${c.id}" ${c.id === trendCat ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>
      <div class="trend">${v.map(x => `<div><span class="num">$${Math.round(x / 100).toLocaleString('en-US')}</span><i style="height:${x / M * 84}%"></i></div>`).join('')}</div><div class="months">${ms.map(m => `<span>${mName(m, { month: 'short' })}</span>`).join('')}</div>
      <p class="dim sm" style="margin-top:14px">${mName(S.cur)} is still in progress.${ms.length < 2 ? ' More months appear here as you go.' : ''}</p>`;
  },
  table() {
    const rows = S.cats.filter(c => !c.gone || spent(vm, c.id) || assigned(vm, c.id));
    const tr = (n, a, s) => `<tr><td>${n}</td><td>${usd(a)}</td><td>${usd(s)}</td><td class="${a < s ? 'red' : ''}">${usd(a - s)}</td></tr>`;
    return `<table><thead><tr><th>Category</th><th>Budget</th><th>Actual</th><th>Left</th></tr></thead><tbody>${rows.map(c => tr(esc(c.name), assigned(vm, c.id), spent(vm, c.id))).join('')}</tbody><tfoot>${tr('Total', totalA(vm), totalS(vm))}</tfoot></table>`;
  },
  hist() { return `<label for="q">Search</label><input type="search" id="q" value="${esc(q)}" placeholder="Category, amount, month, need or want"><div id="hl">${histList()}</div>`; }
};
const txName = t => t.type === 'spend' ? t.name || cat(t.cat)?.name : t.type === 'draw' ? t.amt > 0 ? 'From savings' : 'Back to savings' : t.name || t.src;
function txRow(t) {
  const a = (t.type === 'in' || t.type === 'draw' && t.amt > 0 ? '+' : '') + usd(t.type === 'move' ? Math.abs(t.amt) : t.amt);
  const inner = `${tBadge(t)}<span class="grow"><b>${esc(t.n)}</b>${t.sub ? `<br><span class="tag">${esc(t.sub)}</span>` : ''}</span><span class="num ${a[0] === '+' ? 'good' : ''}">${a}</span>`;
  return t.type === 'move' ? `<div class="li row" style="display:flex">${inner}</div>` : `<button class="li row" style="display:flex" data-a="tx" data-v="${t.id}">${inner}</button>`;
}
const recRow = r => `<button class="li row" style="display:flex" data-a="rec" data-v="${r.id}">${tBadge(r)}<span class="grow"><b>${esc(r.name)}</b><br><span class="sm dim">${toDate(r.date).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}, ${inDays(r.date).toLowerCase()}</span></span><span class="num ${r.type === 'in' ? 'good' : ''}">${r.type === 'in' ? '+' : ''}${usd(r.amt)}</span></button>`;
function donut(rows, T) {
  const C = 2 * Math.PI * 42, gap = rows.length > 1 ? 1.5 : 0; let at = 0;
  return `<div class="donut"><svg viewBox="0 0 100 100" role="img" aria-label="${esc(rows.map(([c, s]) => `${c.name} ${Math.round(s / T * 100)}%`).join(', '))}">${rows.map(([c, s]) => { const w = s / T * C, x = `<circle cx="50" cy="50" r="42" fill="none" stroke-width="11" style="stroke:${color(c.id)}" stroke-dasharray="${Math.max(.6, w - gap)} ${C}" stroke-dashoffset="${-at}"/>`; at += w; return x; }).join('')}</svg><p><span class="dim">Spent</span><b class="num">${usd(T)}</b></p></div>`;
}
/* This month's running total against last month's. Drag across it to read any day. */
let G = null;
function spendCard(now) {
  const pm = addM(S.cur, -1), has = pm >= S.first && totalS(pm) > 0, n = 31, A = [], B = [];
  for (let d = 1; d <= now; d++) A.push(cum(S.cur, d)); if (has) for (let d = 1; d <= lastDay(pm); d++) B.push(cum(pm, d));
  const M = Math.max(1, ...A, ...B) * 1.08, X = d => (d - 1) / (n - 1) * 100, Y = v => 100 - v / M * 100, path = V => V.map((v, i) => `${i ? 'L' : 'M'}${X(i + 1).toFixed(2)} ${Y(v).toFixed(2)}`).join('');
  G = { A, B, X, Y, now, pm, has };
  return `<p class="dim" id="gl"></p><p class="amt num" id="gv" style="font-size:32px"></p><p class="sm" id="gd"></p>
    <div class="graph" id="graph"><svg viewBox="0 0 100 100" preserveAspectRatio="none" role="img" aria-label="Running total of spending this month${has ? ' compared with last month' : ''}">${has ? `<path d="${path(B)}" class="p2"/>` : ''}${A.length > 1 ? `<path d="${path(A)}L${X(now)} 100L0 100Z" class="pa"/><path d="${path(A)}" class="p1"/>` : ''}</svg><i class="cur" id="gc"></i><i class="dot" id="gp"></i></div>
    <div class="row sm dim"><span>1</span><span style="flex:none">31</span></div>
    <div class="key sm"><span><i style="background:var(--accent)"></i>${mName(S.cur)}</span>${has ? `<span><i style="background:var(--base)"></i>${mName(pm)}</span>` : ''}</div>`;
}
function graphAt(d) {
  if (!G || !$('#graph')) return;
  const v = G.A[Math.min(d, G.now) - 1], live = d === G.now, sh = mName(S.cur, { month: 'short' }), b = G.has ? G.B[Math.min(d, G.B.length) - 1] : 0, df = v - b;
  $('#gl').textContent = live ? 'Spent this month' : `Spent by ${sh} ${d}`; $('#gv').textContent = usd(v);
  const e = $('#gd'); e.className = 'sm ' + (!G.has ? 'dim' : df > 0 ? 'red' : 'good');
  e.textContent = !G.has ? 'Next month this compares the two months' : df === 0 ? `Same as ${mName(G.pm)} at this point` : `${usd(Math.abs(df))} ${df > 0 ? 'more' : 'less'} than ${mName(G.pm)} at this point`;
  $('#gc').style.left = $('#gp').style.left = G.X(d) + '%'; $('#gp').style.top = G.Y(v) + '%'; $('#gc').style.opacity = live ? 0 : 1;
}
function histList() {
  const w = q.toLowerCase().replace(/[$,]/g, '').split(/\s+/).filter(Boolean);
  const all = [...S.tx.map(t => ({ ...t, n: txName(t), sub: t.type === 'spend' ? [t.name && cat(t.cat)?.name, t.need && (t.need === 'need' ? 'Need' : 'Want')].filter(Boolean).join(', ') : t.type === 'in' ? 'Money in' : '' })),
    ...S.moves.map(m => ({ ...m, type: 'move', n: (m.amt > 0 ? 'To goal: ' : 'From goal: ') + goal(m.goal)?.name, sub: m.why === 'left' ? 'Month-end leftovers' : '' }))]
    .filter(t => { const h = `${t.n} ${t.sub} ${(Math.abs(t.amt) / 100).toFixed(2)} ${toDate(t.date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`.toLowerCase(); return w.every(x => h.includes(x)); })
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1);
  if (!all.length) return `<p class="dim" style="margin-top:16px">${S.tx.length ? 'Nothing matches that search.' : 'Nothing logged yet.'}</p>`;
  const sp = sum(all.filter(t => t.type === 'spend'), t => t.amt); let d = '';
  return (w.length ? `<p class="dim" style="margin-top:12px">${all.length} found, ${usd(sp)} spent</p>` : '') + all.slice(0, 300).map(t => {
    const h = t.date !== d ? `<p class="grp">${dName(d = t.date)}${t.date.slice(0, 4) !== today().slice(0, 4) ? ', ' + t.date.slice(0, 4) : ''}</p>` : '';
    return h + txRow(t);
  }).join('') + (all.length > 300 ? '<p class="dim">Showing the newest 300. Search to find older ones.</p>' : '');
}

/* ---------- quick budget ----------
   Suggests category targets from one month of totals, in whole dollars.
   Order: giving, needs at last month's level, then savings and wants share the rest.
   If it doesn't fit: wants drop up to half, then savings shrinks, then wants go to zero. */
const kind = c => c.kind || (/fun|subscri|music|movie|game|cloth|shop|entertain/i.test(c.name) ? 'want' : 'need');
const QB = () => S.qb ||= { inc: 0, give: 10, pace: 10, spare: 'save' };
function share(total, w) {
  const W = sum(w); if (!W) return w.map(() => 0);
  const raw = w.map(x => total * x / W), out = raw.map(Math.floor); let left = total - sum(out);
  raw.map((x, i) => [x - out[i], i]).sort((a, b) => b[0] - a[0]).forEach(([, i]) => { if (left > 0) { out[i]++; left--; } });
  return out;
}
// rows: [{ id, giving, kind, tot }] with tot in cents. Returns targets in cents.
function quickPlan(rows, q) {
  const inc = Math.floor(q.inc / 100), gv = rows.filter(r => r.giving), D = r => Math.ceil(r.tot / 100), out = {};
  const give = gv.length ? Math.round(inc * q.give / 100) : 0, need = rows.filter(r => !r.giving && r.kind === 'need'), want = rows.filter(r => !r.giving && r.kind === 'want');
  const N = sum(need, D), W = sum(want, D), aim = Math.round(inc * q.pace / 100), room = inc - give - N; let sv = aim, w = W;
  if (room <= 0) sv = w = 0;
  else if (aim + W > room) { w = Math.min(room, W, Math.max(Math.ceil(W / 2), room - aim)); sv = Math.max(0, room - w); }
  const extra = Math.max(0, room - sv - w); if (q.spare === 'want' && W) w += extra; else sv += extra;
  need.forEach(r => out[r.id] = D(r) * 100);
  share(w, want.map(D)).forEach((v, i) => out[want[i].id] = v * 100); share(give, gv.map(() => 1)).forEach((v, i) => out[gv[i].id] = v * 100);
  const short = Math.max(0, -room) * 100, cut = (W - w) * 100, save = sv * 100;
  const msg = short ? `Needs and giving come to ${usd(short)} more than you have. Lower a need, lower giving, or bring in more.`
    : cut > 0 ? `This trims wants by ${usd(cut)}${sv < aim ? `, and savings still falls short of your ${q.pace}% target` : ` to reach your ${q.pace}% savings target`}.` : 'Last month’s spending fits.';
  return { out, save, short, msg };
}
const lastTot = c => { const m = addM(S.cur, -1); return S.ready && totalS(m) ? spent(m, c.id) : c.tot || 0; };
function quickFields() {
  const q = QB(), opt = (g, v, t, on) => `<button type="button" data-a="qset" data-g="${g}" data-v="${v}" aria-pressed="${on}">${t}</button>`;
  return `<label for="qi">Money you have each month</label>${money('qi', q.inc || S.draw)}<p class="dim sm" style="margin-top:6px">${S.draw ? `Include the ${usd(S.draw)} from savings, plus work and family support.` : 'Include work, gifts and family support.'}</p>
    <p class="lab">What you spent last month</p>${cats().filter(c => !c.giving).map(c => `<div class="q3">${S.ready ? `<b>${esc(c.name)}</b>` : `<input type="text" id="n-${c.id}" value="${esc(c.name)}" aria-label="Category name" placeholder="Category" maxlength="30">`}${money('q-' + c.id, lastTot(c), c.name + ' last month')}<button type="button" class="kind" data-a="kind" data-v="${c.id}" data-k="${kind(c)}">${kind(c) === 'need' ? 'Need' : 'Want'}</button></div>`).join('')}
    ${S.ready ? '' : '<button type="button" class="lnk" data-a="addcat">Add another category</button>'}<p class="dim sm">Tap Need or Want to switch it. Wants get trimmed first.</p>
    <p class="lab">How much to save</p><div class="seg">${opt('pace', 5, 'Easy 5%', q.pace === 5)}${opt('pace', 10, 'Mid 10%', q.pace === 10)}${opt('pace', 20, 'Push 20%', q.pace === 20)}</div>
    ${cats().some(c => c.giving) ? `<label for="qg">Giving, % of your money</label><input type="text" inputmode="numeric" id="qg" value="${q.give}" maxlength="3">` : ''}
    <p class="lab">Extra money goes to</p><div class="seg">${opt('spare', 'save', 'Savings', q.spare === 'save')}${opt('spare', 'want', 'Wants', q.spare === 'want')}</div>`;
}
// Reads the form into state. Returns false if something isn't a number.
function quickRead() {
  const q = QB(), inc = cents($('#qi').value), g = $('#qg') ? Number($('#qg').value || 0) : 0, T = cats().filter(c => $('#q-' + c.id)).map(c => [c, cents($('#q-' + c.id).value)]);
  if (Number.isNaN(inc) || !(g >= 0 && g <= 100) || T.some(([, t]) => Number.isNaN(t))) return false;
  q.inc = inc; if ($('#qg')) q.give = g; T.forEach(([c, t]) => { c.tot = t; c.kind = $(`.kind[data-v="${c.id}"]`).dataset.k; });
  return true;
}
const quickRows = () => cats().map(c => ({ id: c.id, giving: c.giving, kind: kind(c), tot: c.tot || 0 }));
const quickReady = () => QB().inc >= 100 && cats().some(c => !c.giving && c.tot);
function quickSheet() {
  const m = addM(S.cur, -1);
  sheet(form('Suggest a budget', `<p class="dim">${totalS(m) ? `Filled in from what you logged in ${mName(m)}. Change anything.` : 'Enter rough totals and get a target for each category.'}</p>${quickFields()}<div id="qo" aria-live="polite"></div>`, 'Use these targets', 'quick'));
  if (!QB().inc) { const i = sum(S.tx.filter(t => t.type !== 'spend' && mon(t.date) === (totalS(m) ? m : S.cur)), t => t.amt); if (i > 0) $('#qi').value = val(i); }
  quickDraw();
}
function quickDraw() {
  if (!$('#qo')) return; const ok = quickRead(), go = ok && quickReady();
  $('#sheet .btn.w').disabled = !go; err(ok ? '' : 'Use numbers only, like 45 or 45.50.');
  if (!go) { $('#qo').innerHTML = ''; return; }
  const p = quickPlan(quickRows(), QB()), M = Math.max(1, p.save, ...cats().map(c => Math.max(c.tot || 0, p.out[c.id])));
  $('#qo').innerHTML = `<div class="note"><span class="dim">You could save each month</span><p class="amt num" style="font-size:36px">${usd(p.save)}</p><p class="${p.short ? 'red' : ''}">${p.msg}</p></div>
    <div class="key sm dim" style="margin-top:14px"><span><i style="background:var(--base)"></i>Last month</span><span><i style="background:var(--accent)"></i>Suggested</span></div>
    ${cats().map(c => { const v = p.out[c.id], d = v - (c.tot || 0); return `<div class="li"><div class="row"><b>${esc(c.name)}</b><b class="num">${usd(v)}</b></div>${c.giving ? '' : `<div class="two"><i style="width:${(c.tot || 0) / M * 100}%"></i><i style="width:${v / M * 100}%"></i></div>`}<span class="sm dim">${c.giving ? 'Set aside first' : Math.abs(d) < 100 ? 'About the same as last month' : `${usd(Math.abs(d))} ${d < 0 ? 'less' : 'more'} than last month`}</span></div>`; }).join('')}
    <p class="dim sm" style="margin-top:12px">This changes your monthly targets. Money you already assigned this month stays where it is.${star() ? ` When you assign more than your targets, the extra goes to ${esc(star().name)}.` : ' Add a goal so your savings have somewhere to go.'}</p>`;
}

/* ---------- setup ---------- */
const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const needsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone() && window.self === window.top && !S.skip;
function setup() {
  const n = S.step, wrap = (h, p, body, btn, extra = '') => `<form class="setup" data-f="step" novalidate><div class="top">${n ? `<div class="steps" aria-label="Step ${n} of 5">${[1, 2, 3, 4, 5].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>` : ''}<h1>${h}</h1><p>${p}</p></div><div class="body">${body}</div><div class="foot"><p class="err" id="err" role="alert"></p><button class="btn w">${btn}</button>${extra || (n ? '<button type="button" class="lnk" style="text-align:center" data-a="stepback">Back</button>' : '')}</div></form>`;
  if (needsInstall()) return `<div class="setup"><div class="top"><h1>Put this on your Home Screen first</h1><p>Your budget is saved only inside the app on this phone. Safari and the Home Screen app keep separate copies, so add it before you type anything in.</p></div><div class="body"><ol><li>Tap the Share button in Safari. On newer iPhones, tap the three dots first.</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>, then open Titus’ Budget from your Home Screen.</li></ol></div><div class="foot"><button class="lnk" style="text-align:center" data-a="skip">Use it in the browser instead</button></div></div>`;
  return [
    () => wrap('Titus’ Budget', 'Give every dollar a job, see what is left, and save for what matters.', `${verse(V.tower)}<div class="note"><b>Setup takes a few minutes.</b><p>Enter rough totals from last month and the app suggests a budget. Then add one goal and the money you have right now.</p></div><p class="dim sm" style="margin-top:16px">Everything stays on this phone. There is no account and no backup, so deleting the app deletes your budget.</p>`, 'Start setup', '<button type="button" class="lnk" style="text-align:center" data-a="sample">Look around with sample numbers</button>'),
    () => wrap('What’s in savings?', 'You’ll move part of it into your budget each month. This shows how long it will last.', `<label for="s1">Savings balance</label>${money('s1', S.savings)}<label for="s2">Amount to use each month</label>${money('s2', S.draw)}<div class="note" id="run">${runNote()}</div><p class="dim sm" style="margin-top:14px">Leave both blank if you don’t use savings. Don’t include money you’ve set aside for a goal; that comes later.</p>`, 'Next'),
    () => wrap('What did last month look like?', 'Rough totals are enough. The app uses them to suggest a budget.', quickFields(), 'Suggest my budget', '<button type="button" class="lnk" style="text-align:center" data-a="noquick">Set my own targets instead</button><button type="button" class="lnk" style="text-align:center" data-a="stepback">Back</button>'),
    () => wrap(S.sug ? 'Your suggested budget' : 'Plan a normal month', S.sug ? 'Change any amount that doesn’t look right.' : 'About how much does each category need? Your best guess is fine, and you can change it anytime.', `${S.sug ? `<div class="note"><b>${S.sug.short ? 'This doesn’t fit yet' : `Leaves about ${usd(S.sug.save)} a month to save`}</b><p class="${S.sug.short ? 'red' : ''}">${S.sug.msg}</p></div>` : ''}<div class="pair dim sm" style="padding-top:12px"><span>Category</span><span>Monthly target</span></div>${cats().map(c => `<div class="pair"><input type="text" id="n-${c.id}" value="${esc(c.name)}" aria-label="Category name" maxlength="30">${money('t-' + c.id, c.target, c.name + ' target')}</div>`).join('')}<button type="button" class="lnk" data-a="addcat">Add another category</button><p class="dim sm">Clear a name to remove that category.</p>${verse(V.first)}`, 'Next'),
    () => { const g = S.goals[0] || { name: '', target: 0, start: 0 }; return wrap('What are you saving for?', 'Money left over at the end of each month goes here. You can add more goals later.', `<label for="g1">Goal</label><input type="text" id="g1" value="${esc(g.name)}" maxlength="40" placeholder="Laptop, trip, car repairs"><label for="g2">Amount you need</label>${money('g2', g.target)}<label for="g3">Already saved for it</label>${money('g3', g.start)}<p class="dim sm" style="margin-top:14px">Leave this blank to skip it for now.</p>`, 'Next'); },
    () => { const d = Math.min(S.draw, S.savings); return wrap('What do you have to spend now?', 'Count checking and cash. Leave out savings and goal money.', `${money('c1', 0, 'Money on hand', 'xl')}${d ? `<label class="check"><input type="checkbox" id="c2" checked>Also move ${usd(d)} from savings for ${mName(S.cur)}</label>` : ''}<div class="note"><b>Next, give it a job.</b><p>The app suggests how to split it across your categories. Change anything before you save.</p></div>${verse(V.little)}`, 'Finish and assign'); }
  ][n]();
}
function runNote() { const a = S.savings, d = S.draw; if (!a || !d) return 'Enter both amounts to see how long it lasts.'; const n = Math.floor(a / d); return n ? `<b>About ${n} month${n > 1 ? 's' : ''}</b><p>${usd(a)} at ${usd(d)} a month would last through ${mName(addM(S.cur, n - 1), { month: 'long', year: 'numeric' })}.</p>` : 'That is more than you have in savings.'; }
const names = () => { const L = cats().filter(c => !$('#n-' + c.id) || $('#n-' + c.id).value.trim()); if (!L.length) return false; S.cats = L; L.forEach(c => { const e = $('#n-' + c.id); if (e) c.name = e.value.trim(); }); return true; };
function stepSave() {
  const g = id => cents($('#' + id)?.value), bad = ids => ids.some(i => $('#' + i) && Number.isNaN(g(i)));
  const E = 'Use numbers only, like 45 or 45.50.';
  if (S.step === 1) { if (bad(['s1', 's2'])) return err(E); S.savings = g('s1'); S.draw = g('s2'); if (S.draw > S.savings) return err('The monthly amount is more than your savings.'); }
  if (S.step === 2) {
    if (!quickRead()) return err(E); if (!names()) return err('Keep at least one category.');
    if (!QB().inc) return err('Enter the money you have each month.'); if (!quickReady()) return err('Enter at least one total from last month.');
    const p = quickPlan(quickRows(), QB()); cats().forEach(c => c.target = p.out[c.id]); S.sug = { save: p.save, short: p.short, msg: p.msg };
  }
  if (S.step === 3) { if (bad(cats().map(c => 't-' + c.id))) return err(E); if (!cats().some(c => $('#n-' + c.id).value.trim())) return err('Keep at least one category.'); S.cats = cats().map(c => ({ ...c, name: $('#n-' + c.id).value.trim(), target: g('t-' + c.id) })).filter(c => c.name); }
  if (S.step === 4) { if (bad(['g2', 'g3'])) return err(E); const name = $('#g1').value.trim(); if (name && !g('g2')) return err('Add the amount you need.'); if (!name && (g('g2') || g('g3'))) return err('Give the goal a name.'); S.goals = name ? [{ id: S.goals[0]?.id || uid(), name, target: g('g2'), start: g('g3'), star: true }] : []; }
  if (S.step === 5) {
    if (bad(['c1'])) return err(E);
    if (g('c1')) S.tx.push({ id: uid(), type: 'in', amt: g('c1'), src: 'Starting money', date: today() });
    if ($('#c2')?.checked) S.tx.push({ id: uid(), type: 'draw', amt: Math.min(S.draw, S.savings), date: today() });
    S.ready = true; S.cur = S.first = mon(today()); tab = 'home'; navigator.storage?.persist?.().catch(() => {});
    catchUp(); render(); if (pool() > 0) assignSheet(); return true;
  }
  S.step++; save(); render(); return true;
}

/* ---------- sheets ---------- */
function txSheet(t = {}, type = t.type || 'spend') {
  const E = !!t.id, c0 = t.cat || S.last.cat || cats()[0]?.id, c = cat(c0)?.gone && !E ? cats()[0]?.id : c0;
  const list = cats().map(c => [c.id, c.name, usd(assigned(S.cur, c.id) - spent(S.cur, c.id))]);
  if (E && cat(t.cat)?.gone) list.push([t.cat, cat(t.cat).name]);
  sheet(form(E ? 'Edit entry' : 'Add', `${E ? '' : `<div class="seg" style="margin-top:8px"><button type="button" data-a="type" data-v="spend" aria-pressed="${type === 'spend'}">Spent</button><button type="button" data-a="type" data-v="in" aria-pressed="${type === 'in'}">Money in</button></div>`}
    ${money('amt', t.amt, 'Amount', 'xl')}
    ${type === 'spend' ? `<p class="lab">Category and what’s left</p>${chips('cat', list, c)}<div id="nw" ${cat(c)?.giving ? 'hidden' : ''}><p class="lab">Need or want</p>${chips('need', [['need', 'Need'], ['want', 'Want']], t.need || S.last[c] || (cat(c) && kind(cat(c))) || 'need')}</div>`
      : `<p class="lab">From</p>${chips('src', [...new Set(['Odd job', 'Family or gift', 'Other', ...(t.src ? [t.src] : [])])].map(x => [x, x]), t.src || 'Odd job')}`}
    <label for="date">Date</label><input type="date" id="date" value="${t.date || today()}" max="${today()}">
    ${E ? '<button type="button" class="del" style="margin-top:12px" data-a="deltx" data-v="' + t.id + '">Delete entry</button>' : `<label class="check"><input type="checkbox" id="rep">Repeat every month</label><div id="repn" hidden><label for="rname">Name it</label><input type="text" id="rname" maxlength="40" placeholder="Phone plan"></div>`}`,
    E ? 'Save changes' : type === 'spend' ? 'Add spending' : 'Add money', 'tx', `data-type="${type}" data-id="${t.id || ''}"`));
  if (!E) $('#amt').focus(); warn();
}
function warn() {
  const f = $('form[data-f=tx][data-type=spend]'); if (!f) return;
  const a = cents($('#amt').value), id = picked('cat'), d = $('#date').value, old = S.tx.find(t => t.id === f.dataset.id);
  if (!id || !d || mon(d) !== S.cur) return err('');
  const o = spent(S.cur, id) + (a || 0) - assigned(S.cur, id) - (old && old.cat === id && mon(old.date) === S.cur ? old.amt : 0);
  err(a && o > 0 ? `This puts ${cat(id).name} ${usd(o)} over.` : '');
}
function assignSheet() {
  const p = pool(), s = suggest(p), g = star();
  sheet(form('Assign your money', `<p class="dim">Suggested from your category targets. Change any amount.</p><div class="note row"><span>Still to assign</span><b class="num" id="rem"></b></div>
    ${cats().map(c => `<div class="pair"><span><b>${esc(c.name)}</b><br><span class="sm dim">${usd(assigned(S.cur, c.id))} so far${c.target ? ` of ${usd(c.target)}` : ''}</span></span>${money('a-' + c.id, s[c.id], c.name)}</div>`).join('')}
    ${g ? `<div class="pair"><span><b>${esc(g.name)}</b><br><span class="sm dim">Savings goal</span></span>${money('a-goal', s.goal, g.name)}</div>` : ''}`, 'Assign', 'assign'));
  remain();
}
function remain() {
  const xs = [...document.querySelectorAll('[id^="a-"]')].map(e => cents(e.value)), bad = xs.some(Number.isNaN), r = pool() - sum(xs);
  $('#rem').textContent = bad ? '' : usd(r); $('#sheet .btn.w').disabled = bad || r < 0;
  err(bad ? 'Use numbers only, like 45 or 45.50.' : r < 0 ? `That is ${usd(-r)} more than you have.` : '');
}
function catSheet(id) {
  const c = cat(id);
  sheet(form(c ? 'Edit category' : 'New category', `<label for="cn">Name</label><input type="text" id="cn" maxlength="30" value="${esc(c?.name)}"><label for="ct">Monthly target</label>${money('ct', c?.target)}
    ${c ? `<label for="ca">Assigned for ${mName(S.cur)}</label>${money('ca', assigned(S.cur, id))}<p class="dim sm" style="margin-top:6px">${usd(Math.max(0, pool()))} is ready to assign. Lowering this puts money back.</p>` : ''}
    <label class="check"><input type="checkbox" id="cg" ${c?.giving ? 'checked' : ''}>This is giving, so skip need or want</label>
    ${c && cats().length > 1 ? `<button type="button" class="del" data-a="delcat" data-v="${id}">Remove category</button>` : ''}`, 'Save', 'cat', `data-id="${id || ''}"`));
}
function goalSheet(id) {
  const g = goal(id), p = Math.max(0, pool());
  sheet(form(g ? 'Edit goal' : 'New goal', `<label for="gn">Name</label><input type="text" id="gn" maxlength="40" value="${esc(g?.name)}"><label for="gt">Amount you need</label>${money('gt', g?.target)}
    ${g ? `<p class="lab">Move money</p><div class="note row"><span>Saved so far</span><b class="num">${usd(saved(g))}</b></div><div class="chips" data-group="dir" style="margin-top:10px"><button type="button" data-a="pick" data-v="in" aria-pressed="true">Add to goal</button><button type="button" data-a="pick" data-v="out" aria-pressed="false">Take out</button></div><div style="margin-top:10px">${money('gm', 0, 'Amount to move')}</div><p class="dim sm" style="margin-top:6px">${usd(p)} is ready to assign. Money you take out goes back there, so you can put it in a category and spend it.</p>` : `<label for="gs">Already saved for it</label>${money('gs')}`}
    <label class="check"><input type="checkbox" id="gx" ${g?.star || !star() ? 'checked' : ''} ${g?.star ? 'disabled' : ''}>Send month-end leftovers here</label>
    ${g ? `<button type="button" class="del" data-a="delgoal" data-v="${id}">Remove goal</button>` : ''}`, 'Save', 'goal', `data-id="${id || ''}"`));
}
function drawSheet(t = {}) {
  const d = Math.max(0, Math.min(S.draw - drawn(S.cur), savingsNow())), back = t.amt < 0;
  sheet(form(t.id ? 'Edit savings move' : 'Move savings', `<p class="dim">${usd(savingsNow())} in savings. Make the same move at your bank.</p><div class="chips" data-group="dir" style="margin-top:14px"><button type="button" data-a="pick" data-v="in" aria-pressed="${!back}">Into budget</button><button type="button" data-a="pick" data-v="out" aria-pressed="${back}">Back to savings</button></div>${money('dm', t.id ? Math.abs(t.amt) : d, 'Amount', 'xl')}${t.id ? `<button type="button" class="del" style="margin-top:12px" data-a="deltx" data-v="${t.id}">Delete entry</button>` : ''}`, 'Save', 'draw', `data-id="${t.id || ''}"`));
}
function recSheet(id) {
  const r = S.rec.find(r => r.id === id);
  sheet(form(r ? 'Edit repeating item' : 'Add a bill', `<label for="rn">Name</label><input type="text" id="rn" maxlength="40" value="${esc(r?.name)}" placeholder="Phone plan"><label for="ra">Amount each month</label>${money('ra', r?.amt)}
    <label for="rd">Day of the month</label><select id="rd">${Array.from({ length: 31 }, (_, i) => `<option ${i + 1 === (r?.day || +today().slice(8)) ? 'selected' : ''}>${i + 1}</option>`).join('')}</select>
    ${r?.type === 'in' ? '' : `<p class="lab">Category</p>${chips('cat', cats().map(c => [c.id, c.name]), r?.cat || cats()[0]?.id)}<p class="lab">Need or want</p>${chips('need', [['need', 'Need'], ['want', 'Want']], r?.need || 'need')}`}
    ${r ? `<p class="dim sm" style="margin-top:14px">Next one is ${dName(recDate(r))}. Changes don’t affect past entries.</p><button type="button" class="del" data-a="delrec" data-v="${id}">Stop repeating</button>` : '<p class="dim sm" style="margin-top:14px">It logs itself on that day each month. If the day has already passed, it starts next month.</p>'}`, 'Save', 'rec', `data-id="${id || ''}"`));
}
function settings() {
  sheet(form('Settings', `<label for="sb">Savings balance now</label>${money('sb', savingsNow())}<label for="sd">Amount to use each month</label>${money('sd', S.draw)}<div class="note"><b>This budget lives only on this phone</b><p>Deleting the app or clearing Safari’s website data erases it for good.</p></div><button type="button" class="btn alt w" style="margin-top:16px" data-a="refresh">Check for updates</button><p class="dim sm" style="margin-top:6px">Version ${VERSION}. You can also pull down from the top of any screen. Your budget stays as it is.</p><button type="button" class="del" style="margin-top:16px" data-a="wipe1">Erase everything and start over</button><p class="dim sm" style="margin-top:10px">Bible verses are from the Berean Standard Bible, which is in the public domain.</p>`, 'Save', 'settings'));
}
function review(m) {
  const c = S.closed[m] || { sweep: 0, net: 0 }, inn = sum(S.tx.filter(t => t.type !== 'spend' && mon(t.date) === m), t => t.amt), over = S.cats.filter(c => spent(m, c.id) > assigned(m, c.id)), give = sum(S.cats.filter(c => c.giving), c => spent(m, c.id));
  sheet(`<div class="pad"><div class="row"><h2>${mName(m)} review</h2><button class="icon" data-a="donereview" aria-label="Close">${ic(I.x)}</button></div>
    <p class="num" style="font-size:52px;font-weight:700;line-height:1.1;margin-top:8px">${usd(Math.abs(c.net))}</p><p>${c.net >= 0 ? 'left over at month’s end' : 'more spent than you assigned'}</p>
    <div class="note">${c.sweep ? `${usd(c.sweep)} moved to ${esc(c.goal)}.` : c.net > 0 ? 'It went back to Ready to assign.' : c.net < 0 ? 'That came out of money you hadn’t assigned yet.' : 'You planned it to the dollar.'}</div>
    <div style="display:grid;gap:10px;margin:20px 0">${row('Money in', usd(inn))}${row('Spent', usd(totalS(m)))}${row('Given', usd(give))}</div>
    <h2>${over.length ? 'Went over' : 'Nothing went over'}</h2><div style="display:grid;gap:10px;margin:10px 0 20px">${over.map(c => row(esc(c.name), usd(spent(m, c.id) - assigned(m, c.id)) + ' over')).join('') || '<p>You stayed inside every category.</p>'}</div>
    <h2>Think it over</h2><p style="margin-top:6px">${over.length ? 'Was the target too low, or was the spending more than you meant? Change the target if it wasn’t realistic.' : 'What do you want to do differently this month, and what is worth repeating?'}</p>${verse(over.length ? V.mercies : V.flocks)}
    <div class="foot"><button class="btn w" data-a="donereview">${S.review === m ? `Plan ${mName(S.cur)}` : 'Done'}</button></div></div>`);
}

/* ---------- saving forms ---------- */
const FORMS = {
  step: stepSave,
  tx(f) {
    const type = f.dataset.type, amt = cents($('#amt').value), date = $('#date').value, id = f.dataset.id, name = $('#rname')?.value.trim();
    if (!amt) return err('Enter an amount, like 12 or 12.50.');
    if (!date || date > today()) return err('Pick today or an earlier date.');
    if ($('#rep')?.checked && !name) return err('Name the repeating item.');
    const t = { type, amt, date };
    if (type === 'spend') { t.cat = picked('cat'); if (!t.cat) return err('Pick a category.'); t.need = cat(t.cat).giving ? null : picked('need'); S.last.cat = t.cat; if (t.need) S.last[t.cat] = t.need; } else t.src = picked('src');
    if (id) Object.assign(S.tx.find(x => x.id === id), t);
    else {
      if (name && $('#rep').checked) { t.name = name; S.rec.push({ id: uid(), ...t, day: +date.slice(8), next: addM(mon(date), 1) }); }
      S.tx.push({ id: uid(), ...t });
      if (mon(date) < S.first) S.first = mon(date);
    }
    catchUp(); done(id ? 'Saved' : type === 'spend' ? `Added ${usd(amt)}` : `${usd(amt)} added`);
    if (!id && type === 'in' && pool() > 0) assignSheet();
  },
  quick() { if (!quickRead() || !quickReady()) return; const p = quickPlan(quickRows(), QB()); remove('Targets updated', () => cats().forEach(c => c.target = p.out[c.id])); },
  assign() {
    const A = S.A[S.cur] ??= {};
    cats().forEach(c => A[c.id] = (A[c.id] || 0) + cents($('#a-' + c.id).value));
    const g = $('#a-goal') && cents($('#a-goal').value); if (g) S.moves.push({ id: uid(), goal: star().id, amt: g, date: today(), why: 'add' });
    done(pool() ? 'Assigned' : 'Every dollar has a job');
  },
  cat(f) {
    const name = $('#cn').value.trim(), target = cents($('#ct').value), a = $('#ca') ? cents($('#ca').value) : 0;
    if (!name) return err('Give the category a name.'); if (Number.isNaN(target + a)) return err('Use numbers only, like 45 or 45.50.');
    let c = cat(f.dataset.id);
    if (c && a - assigned(S.cur, c.id) > Math.max(0, pool())) return err(`You only have ${usd(Math.max(0, pool()))} more to assign.`);
    if (!c) S.cats.push(c = { id: uid() });
    Object.assign(c, { name, target, giving: $('#cg').checked }); if ($('#ca')) (S.A[S.cur] ??= {})[c.id] = a;
    done('Saved');
  },
  goal(f) {
    const name = $('#gn').value.trim(), target = cents($('#gt').value), mv = $('#gm') ? cents($('#gm').value) : 0, start = $('#gs') ? cents($('#gs').value) : 0, out = picked('dir') === 'out';
    if (!name) return err('Give the goal a name.'); if (Number.isNaN(target + mv + start)) return err('Use numbers only, like 45 or 45.50.'); if (!target) return err('Add the amount you need.');
    let g = goal(f.dataset.id);
    if (mv && !out && mv > pool()) return err(`You only have ${usd(Math.max(0, pool()))} ready to assign.`);
    if (mv && out && mv > saved(g)) return err(`This goal only has ${usd(saved(g))}.`);
    if (!g) S.goals.push(g = { id: uid(), start });
    Object.assign(g, { name, target }); if ($('#gx').checked) S.goals.forEach(x => x.star = x === g);
    if (mv) S.moves.push({ id: uid(), goal: g.id, amt: out ? -mv : mv, date: today(), why: 'add' });
    done('Saved');
  },
  draw(f) {
    const a = cents($('#dm').value), out = picked('dir') === 'out', old = S.tx.find(t => t.id === f.dataset.id), was = old?.amt || 0, amt = out ? -a : a;
    if (!a) return err('Enter an amount.');
    if (amt - was > savingsNow()) return err('That is more than you have in savings.');
    if (pool() + amt - was < 0) return err('That money is already assigned. Lower a category first.');
    if (old) old.amt = amt; else S.tx.push({ id: uid(), type: 'draw', amt, date: today() });
    done('Saved'); if (!old && !out && pool() > 0) assignSheet();
  },
  rec(f) {
    let r = S.rec.find(r => r.id === f.dataset.id); const name = $('#rn').value.trim(), amt = cents($('#ra').value), day = +$('#rd').value;
    if (!name || !amt) return err('Enter a name and an amount.'); if (r?.type !== 'in' && !picked('cat')) return err('Pick a category.');
    if (!r) { S.rec.push(r = { id: uid(), type: 'spend', next: Math.min(day, lastDay(S.cur)) >= +today().slice(8) ? S.cur : addM(S.cur, 1) }); }
    Object.assign(r, { name, amt, day });
    if (r.type === 'spend') { r.cat = picked('cat'); r.need = cat(r.cat).giving ? null : picked('need'); }
    addRepeats(S.cur, today()); done('Saved');
  },
  settings() {
    const b = cents($('#sb').value), d = cents($('#sd').value); if (Number.isNaN(b + d)) return err('Use numbers only, like 45 or 45.50.');
    S.savings += b - savingsNow(); S.draw = d; done('Saved');
  }
};
function done(msg, undo) { save(); close(); render(); toast(msg, undo); }
function remove(msg, fn) { const was = JSON.stringify(S); fn(); done(msg, () => { S = JSON.parse(was); save(); render(); }); }

/* ---------- actions ---------- */
const ACT = {
  tab: v => { if (v === 'hist') { v = 'back'; view = 'hist'; } tab = v; render(); scrollTo(0, 0); }, add: () => txSheet(), close, assign: assignSheet, cat: catSheet, goal: goalSheet, rec: recSheet, settings, draw: () => drawSheet(),
  view: v => { view = v; render(); }, mon: v => { vm = addM(vm, +v); render(); }, tip: () => { tipN++; const y = scrollY; render(); scrollTo(0, y); },
  tx: v => { const t = S.tx.find(t => t.id === v); t.type === 'draw' ? drawSheet(t) : txSheet(t); },
  type: v => { const a = $('#amt').value; txSheet({}, v); $('#amt').value = a; warn(); },
  pick: (v, b) => { b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); if (b.parentElement.dataset.group === 'cat') { if ($('#nw')) $('#nw').hidden = !!cat(v)?.giving; const n = S.last[v]; if (n) $('[data-group=need]').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === n)); } warn(); },
  deltx: v => remove('Entry deleted', () => S.tx = S.tx.filter(t => t.id !== v)),
  delrec: v => remove('It won’t repeat anymore', () => S.rec = S.rec.filter(r => r.id !== v)),
  delcat: v => remove('Category removed', () => { cat(v).gone = true; S.rec = S.rec.filter(r => r.cat !== v); if (S.A[S.cur]) S.A[S.cur][v] = Math.min(assigned(S.cur, v), spent(S.cur, v)); if (S.last.cat === v) delete S.last.cat; }),
  delgoal: v => { const g = goal(v), a = saved(g); remove(a ? `${usd(a)} is ready to assign` : 'Goal removed', () => { if (a) S.moves.push({ id: uid(), goal: v, amt: -a, date: today(), why: 'add' }); g.gone = true; g.star = false; const n = goals()[0]; if (n && !star()) n.star = true; }); },
  undo: () => { const u = toast.undo; $('#toast').classList.remove('on'); u?.(); },
  ms: () => sheet(`<div class="pad"><div class="row"><h2>Milestones</h2><button class="icon" data-a="close" aria-label="Close">${ic(I.x)}</button></div>${MS.map(([id, t]) => `<div class="li row ${S.ms[id] ? '' : 'dim'}" style="display:flex"><span>${t}</span><span class="sm">${S.ms[id] ? toDate(S.ms[id]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Not yet'}</span></div>`).join('')}${verse(V.weary)}</div>`),
  review: v => review(v), donereview: () => { S.review = null; save(); close(); render(); },
  stepback: () => { S.step--; save(); render(); }, skip: () => { S.skip = true; render(); },
  quick: quickSheet, noquick: () => { S.sug = null; S.step = 3; save(); render(); },
  qset: (v, b) => { QB()[b.dataset.g] = b.dataset.g === 'pace' ? +v : v; b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); quickDraw(); },
  kind: (v, b) => { const k = b.dataset.k === 'need' ? 'want' : 'need'; b.dataset.k = k; b.textContent = k === 'need' ? 'Need' : 'Want'; quickDraw(); },
  refresh: async (v, b) => { b.disabled = true; b.textContent = 'Checking'; if (!await refresh()) { b.disabled = false; b.textContent = 'Check for updates'; close(); } },
  addcat: () => { if ($('#qi')) quickRead(); cats().forEach(c => { const n = $('#n-' + c.id), t = $('#t-' + c.id); if (n) c.name = n.value; if (t) c.target = cents(t.value) || 0; }); const c = { id: uid(), name: '', target: 0, giving: false }; S.cats.push(c); render(); $('#n-' + c.id).focus(); },
  wipe1: (v, b) => { b.textContent = 'Tap again to erase it all'; b.dataset.a = 'wipe2'; },
  wipe2: () => { const skip = S.skip; S = blank(); S.skip = skip; done('Erased'); },
  sample
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) ACT[b.dataset.a](b.dataset.v, b); });
document.addEventListener('submit', e => { e.preventDefault(); FORMS[e.target.dataset.f](e.target); });
document.addEventListener('input', e => {
  const i = e.target.id;
  if (i.startsWith('a-')) remain(); else if (i.startsWith('q-') || i === 'qi' || i === 'qg') quickDraw(); else if (i === 'amt' || i === 'date') warn();
  else if (i === 'rep') { $('#repn').hidden = !e.target.checked; if (e.target.checked) $('#sheet').scrollTop = 9999; }
  else if (i === 'q') { q = e.target.value; $('#hl').innerHTML = histList(); }
  else if (i === 'tc') { trendCat = e.target.value; render(); $('#tc').focus(); }
  else if (i === 's1' || i === 's2') { S.savings = cents($('#s1').value) || 0; S.draw = cents($('#s2').value) || 0; $('#run').innerHTML = runNote(); }
});
for (const ev of ['pointerdown', 'pointermove']) document.addEventListener(ev, e => { const g = e.target.closest?.('#graph'); if (!g) { if (ev === 'pointerdown' && $('#graph')) graphAt(G.now); return; } const b = g.getBoundingClientRect(); graphAt(Math.max(1, Math.min(G.now, Math.round((e.clientX - b.left) / b.width * 30) + 1))); });
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') close(); });
$('#sheet').addEventListener('close', () => { if (S.review && S.ready && $('#sheet').querySelector('[data-a=donereview]')) { S.review = null; save(); } });

function render() {
  const n = $('#nav'); n.hidden = !S.ready;
  $('#app').style.paddingBottom = S.ready ? '' : 0;
  if (!S.ready) { $('#app').innerHTML = setup(); scrollTo(0, 0); return; }
  $('#app').innerHTML = (S.sample ? '<div class="sample row"><span>These are sample numbers.</span><button class="lnk" data-a="wipe2">Start my own</button></div>' : '') + (saveFailed ? '<p class="sample red">This browser isn’t saving your changes. Turn off Private Browsing or free up space.</p>' : '') + SCREENS[tab]();
  n.innerHTML = `<div>${[['home', 'Dashboard'], ['budget', 'Budget'], ['add'], ['rec', 'Recurring'], ['back', 'Spending']].map(([k, t]) => t ? `<button data-a="tab" data-v="${k}" ${k === tab ? 'aria-current="page"' : ''}>${ic({ rec: I.repeat, back: I.pie }[k] || I[k])}${t}</button>` : `<button class="add" data-a="add" aria-label="Add spending or money">${ic(I.add, 28)}</button>`).join('')}</div>`;
  if (tab === 'home') graphAt(G.now);
}

/* ---------- sample data ---------- */
function sample() {
  S = blank(); Object.assign(S, { ready: true, sample: true, savings: 420000, draw: 30000 });
  S.cats.push({ id: uid(), name: 'Phone and subscriptions', target: 3700, giving: false });
  const [gv, fd, gs, sc, ph] = S.cats; [gv.target, fd.target, gs.target, sc.target] = [4000, 18000, 9000, 6000];
  const now = mon(today()), day = +today().slice(8), g = { id: uid(), name: 'New laptop', target: 90000, start: 25000, star: true };
  S.goals = [g, { id: uid(), name: 'Mission trip', target: 60000, start: 8000 }];
  S.first = S.cur = addM(now, -3);
  const T = (m, d, type, amt, x) => { if (m < now || d <= day) S.tx.push({ id: uid(), type, amt, date: `${m}-${p2(d)}`, ...x }); };
  [0, 1, 2, 3].forEach(i => {
    const m = S.cur, k = [0, 9, -6, 4][i];
    T(m, 1, 'draw', 30000, {}); T(m, 1, 'in', 5000, { src: 'Family or gift' }); T(m, 1, 'in', 6000 + k * 100, { src: 'Odd job' });
    const s = suggest(pool()); S.A[m] = {}; cats().forEach(c => S.A[m][c.id] = s[c.id]); if (s.goal) S.moves.push({ id: uid(), goal: g.id, amt: s.goal, date: m + '-01', why: 'add' });
    T(m, 1, 'spend', 4000, { cat: gv.id }); T(m, 2, 'spend', 4200 + k * 60, { cat: fd.id, need: 'need' }); T(m, 3, 'spend', 3150, { cat: gs.id, need: 'need' });
    T(m, 6, 'spend', 1245, { cat: fd.id, need: 'want' }); T(m, 9, 'spend', 3999 + k * 50, { cat: sc.id, need: 'need' }); T(m, 13, 'spend', 3875 + k * 70, { cat: fd.id, need: 'need' }); T(m, 15, 'spend', 2500, { cat: ph.id, need: 'need', name: 'Phone plan' }); T(m, 29, 'spend', 1199, { cat: ph.id, need: 'want', name: 'Music plan' }); T(m, 17, 'spend', 3320, { cat: gs.id, need: 'need' }); T(m, 21, 'spend', 1460, { cat: fd.id, need: 'want' });
    if (m < now) closeMonth();
  });
  for (const [name, amt, dd, need] of [['Phone plan', 2500, 15, 'need'], ['Music plan', 1199, 29, 'want']]) S.rec.push({ id: uid(), type: 'spend', name, amt, cat: ph.id, need, day: dd, next: dd <= day ? addM(now, 1) : now });
  S.review = null; for (let i = 0; i < 6; i++) { const d = new Date(); d.setDate(d.getDate() - 7 * i); S.weeks.push(week(d)); }
  tab = 'home'; save(); render(); scrollTo(0, 0);
}

/* ---------- start ---------- */
const wake = () => { catchUp(); if (!$('#sheet').open) { render(); if (S.ready && S.review) review(S.review); } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.ready && !$('#sheet').open) wake(); });
addEventListener('storage', e => { if (e.key === KEY) { S = read() || blank(); if (!$('#sheet').open) render(); } });
wake();
/* ---------- updates ----------
   Bump VERSION here and the cache name in sw.js together with every release.
   The app looks for a newer version when it opens, when it comes back to the front, and on pull-to-refresh. */
const busy = () => $('#sheet').open || (!S.ready && S.step > 0);
let reg = null, stale = false, going = false;
const reload = () => { if (!going) { going = true; location.reload(); } };
const swap = () => { if (stale && !busy()) reload(); };
$('#sheet').addEventListener('close', () => setTimeout(swap, 300));
if ('serviceWorker' in navigator && window.self === window.top && location.protocol === 'https:') {
  const had = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (had) { stale = true; swap(); } });
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(r => { reg = r; }).catch(() => {});
  for (const ev of ['visibilitychange', 'pageshow', 'online']) (ev === 'visibilitychange' ? document : window).addEventListener(ev, () => { if (!document.hidden) reg?.update().catch(() => {}); });
}
async function refresh() {
  try {
    // Ask the server directly, so being offline never swaps a working app for an error.
    const r = await fetch('./', { cache: 'no-store', signal: AbortSignal.timeout?.(8000) });
    if (!r.ok || navigator.onLine === false) throw 0;
    await reg?.update().catch(() => {}); reload(); return true;
  } catch { toast('You’re offline. Try again when you’re connected.'); return false; }
}
/* Pull down from the top to refresh, only in the Home Screen app. Browsers have their own. */
if (standalone()) {
  document.documentElement.classList.add('installed');
  const P = document.createElement('div'), GO = 70; P.id = 'ptr'; P.setAttribute('aria-hidden', 'true'); P.innerHTML = '<i></i><span></span>'; $('#app').before(P);
  let y0 = null, d = 0, on = false;
  const show = (h, t) => { P.style.height = h + 'px'; P.lastElementChild.textContent = t; P.firstElementChild.style.transform = `rotate(${h * 4}deg)`; };
  document.addEventListener('touchstart', e => { d = 0; y0 = !on && scrollY <= 0 && e.touches.length === 1 && !busy() && !e.target.closest('#graph') ? e.touches[0].clientY : null; }, { passive: true });
  document.addEventListener('touchmove', e => { if (y0 === null) return; d = Math.max(0, Math.min(110, (e.touches[0].clientY - y0) * .5)); P.classList.remove('ease'); show(d, d >= GO ? 'Release to refresh' : 'Pull to refresh'); }, { passive: true });
  const end = async go => { if (y0 === null) return; y0 = null; P.classList.add('ease'); if (!go || d < GO) return show(0, ''); on = true; P.classList.add('spin'); show(56, 'Refreshing'); if (!await refresh()) { P.classList.remove('spin'); show(0, ''); on = false; } };
  document.addEventListener('touchend', () => end(true)); document.addEventListener('touchcancel', () => end(false));
}
}
