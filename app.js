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
const KEY = 'titus-budget';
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
const bar = (a, b, over) => `<div class="bar${over ? ' over' : ''}"><i style="width:${b > 0 ? Math.min(100, Math.max(0, a / b * 100)) : a > 0 ? 100 : 0}%"></i></div>`;
const money = (id, v = 0, label = '', xl = '') => `<div class="money ${xl}"><input type="text" inputmode="decimal" autocomplete="off" id="${id}" value="${val(v)}" placeholder="0" ${label ? `aria-label="${esc(label)}"` : ''}></div>`;
const verse = v => `<p class="verse">“${v[1].replace(/[,;]$/, '')}”<cite>${v[0]}</cite></p>`;
const row = (a, b, cls = '') => `<div class="row ${cls}"><span>${a}</span><span class="num">${b}</span></div>`;
const top = (t, x = '') => `<div class="head row"><h1>${t}</h1>${x}</div>`;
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
const SCREENS = {
  home() {
    const l = left(), a = totalA(S.cur), s = totalS(S.cur), p = pool(), g = star(), days = Math.max(1, lastDay(S.cur) - (mon(today()) === S.cur ? +today().slice(8) : 1) + 1), t = tip(), n = streak(), big = usd(l);
    const toDraw = Math.min(S.draw - drawn(S.cur), savingsNow());
    return `<div class="hero"><div class="row"><h2>Left to spend in ${mName(S.cur)}</h2><button class="icon" data-a="settings" aria-label="Settings">${ic(I.gear)}</button></div>
      <p class="amt ${big.length > 6 ? 'long' : ''}">${big}</p>
      <p>${l > 0 ? `${l / days < 100 ? 'Less than $1' : 'About ' + usd(Math.floor(l / days / 100) * 100)} a day for ${days} more day${days > 1 ? 's' : ''}` : l < 0 ? 'You have spent more than you assigned this month' : a ? 'Everything assigned has been spent' : 'Assign money to start the month'}</p>
      ${a ? bar(s, a, s > a) + `<p class="sm" style="margin-top:6px">${usd(s)} spent of ${usd(a)} assigned</p>` : ''}</div>
      ${p > 0 ? `<div class="pool row"><span><b>${usd(p)}</b><br>ready to assign</span><button class="btn" data-a="assign">Assign it</button></div>`
        : p < 0 ? `<div class="pool row"><span><b>${usd(-p)}</b><br>${a ? 'assigned that you don’t have' : 'overspent last month. New money covers this first.'}</span>${a ? '<button class="btn" data-a="tab" data-v="budget">Fix it</button>' : ''}</div>` : ''}
      <section>${g ? `<button class="li" style="padding:0" data-a="goal" data-v="${g.id}"><div class="row"><h2>${esc(g.name)}</h2><span class="num">${g.target ? Math.min(100, Math.floor(saved(g) / g.target * 100)) : 0}%</span></div><div class="bar" style="height:16px;border-radius:8px;margin:12px 0 8px"><i style="width:${g.target ? Math.min(100, saved(g) / g.target * 100) : 0}%"></i></div><span>${usd(saved(g))} saved of ${usd(g.target)}</span></button>`
        : `<h2>No savings goal yet</h2><p class="dim" style="margin:6px 0 14px">Leftover money moves to your starred goal at month’s end.</p><button class="btn alt" data-a="goal">Add a goal</button>`}</section>
      ${S.savings ? `<section><div class="row"><h2>Savings</h2><span class="num">${usd(savingsNow())}</span></div><p class="dim">${runway()}</p>
        <button class="btn alt" style="margin-top:14px" data-a="draw">${toDraw > 0 ? `Move ${usd(toDraw)} into ${mName(S.cur)}` : 'Move money'}</button></section>` : ''}
      <section><h2>${t[0]}</h2><p style="margin-top:6px">${t[1]}</p>${verse(t[2])}<button class="lnk" data-a="tip">Next tip</button></section>
      <section><button class="li row" style="display:flex;padding:0" data-a="ms"><span><b>${n} week${n === 1 ? '' : 's'} in a row</b><br><span class="dim">${Object.keys(S.ms).length} of ${MS.length} milestones reached</span></span><span class="lnk">See all</span></button></section>`;
  },
  budget() {
    const p = pool();
    return top('Budget', `<button class="lnk" data-a="cat">Add category</button>`) +
      `<div class="pool row"><span><b>${usd(p)}</b><br>${p < 0 ? totalA(S.cur) ? 'more assigned than you have. Lower a category below.' : 'overspent last month. New money covers this first.' : p ? 'ready to assign' : 'Every dollar has a job'}</span>${p > 0 ? '<button class="btn" data-a="assign">Assign it</button>' : ''}</div>
      <section style="padding-top:8px">${cats().map(c => { const a = assigned(S.cur, c.id), s = spent(S.cur, c.id), o = s > a;
        return `<button class="li" data-a="cat" data-v="${c.id}"><div class="row"><b>${esc(c.name)}</b><span class="num ${o ? 'red' : ''}">${o ? usd(s - a) + ' over' : usd(a - s) + ' left'}</span></div>${bar(s, a, o)}<span class="sm dim">${usd(s)} spent of ${usd(a)} assigned${c.target ? `, target ${usd(c.target)}` : ''}</span></button>`; }).join('') || '<p class="dim">Add a category to start.</p>'}</section>
      <section><h2>Repeating every month</h2>${S.rec.map(r => `<button class="li row" style="display:flex" data-a="rec" data-v="${r.id}"><span><b>${esc(r.name)}</b><br><span class="sm dim">${r.type === 'in' ? 'Money in' : esc(cat(r.cat)?.name)}, day ${r.day}</span></span><span class="num">${r.type === 'in' ? '+' : ''}${usd(r.amt)}</span></button>`).join('') || '<p class="dim" style="margin-top:6px">Turn on “Repeat every month” when you add something, and it logs itself from then on.</p>'}</section>`;
  },
  goals() {
    return top('Goals', `<button class="lnk" data-a="goal">Add goal</button>`) +
      `<section style="padding-top:0">${goals().map(g => `<button class="li" data-a="goal" data-v="${g.id}"><div class="row"><b>${esc(g.name)}</b><span class="num">${usd(saved(g))}</span></div>${bar(saved(g), g.target)}<span class="sm dim">${saved(g) >= g.target ? 'Reached' : usd(g.target - saved(g)) + ' to go'} of ${usd(g.target)}${g.star ? '. Starred: gets leftover money' : ''}</span></button>`).join('') || '<p class="dim">Name something worth saving for and add the amount you need.</p>'}</section>
      <section><h2>Why save</h2><p style="margin-top:6px">Saving a little each month means a big purchase never has to become a debt.</p>${verse(V.lender)}</section>`;
  },
  back() {
    vm = vm && vm >= S.first && vm <= S.cur ? vm : S.cur;
    const pick = `<div class="row" style="margin:14px 0"><button class="icon" data-a="mon" data-v="-1" aria-label="Previous month" ${vm <= S.first ? 'disabled style="opacity:.25"' : ''}>${ic(I.prev)}</button><h2 style="text-align:center">${mName(vm, { month: 'long', year: 'numeric' })}</h2><button class="icon rot" data-a="mon" data-v="1" aria-label="Next month" ${vm >= S.cur ? 'disabled style="opacity:.25"' : ''}>${ic(I.prev)}</button></div>`;
    return top('Look back') + `<section style="padding-top:0"><div class="seg">${[['break', 'Spending'], ['trend', 'Trend'], ['table', 'Table'], ['hist', 'History']].map(([v, t]) => `<button data-a="view" data-v="${v}" aria-pressed="${v === view}">${t}</button>`).join('')}</div>${view === 'break' || view === 'table' ? pick : ''}${VIEWS[view]()}</section>`;
  }
};
const VIEWS = {
  break() {
    const T = totalS(vm), rows = S.cats.map(c => [c, spent(vm, c.id)]).filter(r => r[1]).sort((a, b) => b[1] - a[1]);
    if (!T) return `<p class="dim">No spending logged in ${mName(vm)}.</p>`;
    const nn = sum(spends(vm).filter(t => t.need === 'need'), t => t.amt), w = sum(spends(vm).filter(t => t.need === 'want'), t => t.amt);
    return `<p class="num" style="font-size:40px;font-weight:700;line-height:1.1">${usd(T)}</p><p class="dim">spent</p>
      ${rows.map(([c, s]) => `<div class="li"><div class="row"><b>${esc(c.name)}</b><span class="num">${usd(s)}</span></div>${bar(s, rows[0][1])}<span class="sm dim">${Math.round(s / T * 100)}% of spending</span></div>`).join('')}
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
function histList() {
  const w = q.toLowerCase().replace(/[$,]/g, '').split(/\s+/).filter(Boolean);
  const all = [...S.tx.map(t => ({ ...t, n: txName(t), sub: t.type === 'spend' ? [t.name && cat(t.cat)?.name, t.need && (t.need === 'need' ? 'Need' : 'Want')].filter(Boolean).join(', ') : t.type === 'in' ? 'Money in' : '' })),
    ...S.moves.map(m => ({ ...m, type: 'move', n: (m.amt > 0 ? 'To goal: ' : 'From goal: ') + goal(m.goal)?.name, sub: m.why === 'left' ? 'Month-end leftovers' : '' }))]
    .filter(t => { const h = `${t.n} ${t.sub} ${(Math.abs(t.amt) / 100).toFixed(2)} ${toDate(t.date).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })}`.toLowerCase(); return w.every(x => h.includes(x)); })
    .sort((a, b) => a.date < b.date ? 1 : a.date > b.date ? -1 : a.id < b.id ? 1 : -1);
  if (!all.length) return `<p class="dim" style="margin-top:16px">${S.tx.length ? 'Nothing matches that search.' : 'Nothing logged yet.'}</p>`;
  const sp = sum(all.filter(t => t.type === 'spend'), t => t.amt); let d = '';
  return (w.length ? `<p class="dim" style="margin-top:12px">${all.length} found, ${usd(sp)} spent</p>` : '') + all.slice(0, 300).map(t => {
    const h = t.date !== d ? `<p class="grp">${dName(d = t.date)}${t.date.slice(0, 4) !== today().slice(0, 4) ? ', ' + t.date.slice(0, 4) : ''}</p>` : '', a = (t.type === 'spend' ? '' : t.type === 'move' ? '' : t.amt > 0 ? '+' : '') + usd(t.type === 'move' ? Math.abs(t.amt) : t.amt);
    const inner = `<span><b>${esc(t.n)}</b>${t.sub ? `<br><span class="tag">${esc(t.sub)}</span>` : ''}</span><span class="num">${a}</span>`;
    return h + (t.type === 'move' ? `<div class="li row" style="display:flex">${inner}</div>` : `<button class="li row" style="display:flex" data-a="tx" data-v="${t.id}">${inner}</button>`);
  }).join('') + (all.length > 300 ? '<p class="dim">Showing the newest 300. Search to find older ones.</p>' : '');
}

/* ---------- setup ---------- */
const standalone = () => navigator.standalone || matchMedia('(display-mode: standalone)').matches;
const needsInstall = () => /iPhone|iPad|iPod/.test(navigator.userAgent) && !standalone() && window.self === window.top && !S.skip;
function setup() {
  const n = S.step, wrap = (h, p, body, btn, extra = '') => `<form class="setup" data-f="step" novalidate><div class="top">${n ? `<div class="steps" aria-label="Step ${n} of 4">${[1, 2, 3, 4].map(i => `<i class="${i <= n ? 'on' : ''}"></i>`).join('')}</div>` : ''}<h1>${h}</h1><p>${p}</p></div><div class="body">${body}</div><div class="foot"><p class="err" id="err" role="alert"></p><button class="btn w">${btn}</button>${extra || (n ? '<button type="button" class="lnk" style="text-align:center" data-a="stepback">Back</button>' : '')}</div></form>`;
  if (needsInstall()) return `<div class="setup"><div class="top"><h1>Put this on your Home Screen first</h1><p>Your budget is saved only inside the app on this phone. Safari and the Home Screen app keep separate copies, so add it before you type anything in.</p></div><div class="body"><ol><li>Tap the Share button in Safari. On newer iPhones, tap the three dots first.</li><li>Scroll down and tap <b>Add to Home Screen</b>.</li><li>Tap <b>Add</b>, then open Titus’ Budget from your Home Screen.</li></ol></div><div class="foot"><button class="lnk" style="text-align:center" data-a="skip">Use it in the browser instead</button></div></div>`;
  return [
    () => wrap('Titus’ Budget', 'Give every dollar a job, see what is left, and save for what matters.', `${verse(V.tower)}<div class="note"><b>Setup takes a few minutes.</b><p>You’ll enter your savings, a monthly target for each category, one goal, and the money you have right now.</p></div><p class="dim sm" style="margin-top:16px">Everything stays on this phone. There is no account and no backup, so deleting the app deletes your budget.</p>`, 'Start setup', '<button type="button" class="lnk" style="text-align:center" data-a="sample">Look around with sample numbers</button>'),
    () => wrap('What’s in savings?', 'You’ll move part of it into your budget each month. This shows how long it will last.', `<label for="s1">Savings balance</label>${money('s1', S.savings)}<label for="s2">Amount to use each month</label>${money('s2', S.draw)}<div class="note" id="run">${runNote()}</div><p class="dim sm" style="margin-top:14px">Leave both blank if you don’t use savings. Don’t include money you’ve set aside for a goal; that comes later.</p>`, 'Next'),
    () => wrap('Plan a normal month', 'About how much does each category need? Your best guess is fine, and you can change it anytime.', `<div class="pair dim sm" style="padding-top:12px"><span>Category</span><span>Monthly target</span></div>${cats().map(c => `<div class="pair"><input type="text" id="n-${c.id}" value="${esc(c.name)}" aria-label="Category name" maxlength="30">${money('t-' + c.id, c.target, c.name + ' target')}</div>`).join('')}<button type="button" class="lnk" data-a="addcat">Add another category</button><p class="dim sm">Clear a name to remove that category.</p>${verse(V.first)}`, 'Next'),
    () => { const g = S.goals[0] || { name: '', target: 0, start: 0 }; return wrap('What are you saving for?', 'Money left over at the end of each month goes here. You can add more goals later.', `<label for="g1">Goal</label><input type="text" id="g1" value="${esc(g.name)}" maxlength="40" placeholder="Laptop, trip, car repairs"><label for="g2">Amount you need</label>${money('g2', g.target)}<label for="g3">Already saved for it</label>${money('g3', g.start)}<p class="dim sm" style="margin-top:14px">Leave this blank to skip it for now.</p>`, 'Next'); },
    () => { const d = Math.min(S.draw, S.savings); return wrap('What do you have to spend now?', 'Count checking and cash. Leave out savings and goal money.', `${money('c1', 0, 'Money on hand', 'xl')}${d ? `<label class="check"><input type="checkbox" id="c2" checked>Also move ${usd(d)} from savings for ${mName(S.cur)}</label>` : ''}<div class="note"><b>Next, give it a job.</b><p>The app suggests how to split it across your categories. Change anything before you save.</p></div>${verse(V.little)}`, 'Finish and assign'); }
  ][n]();
}
function runNote() { const a = S.savings, d = S.draw; if (!a || !d) return 'Enter both amounts to see how long it lasts.'; const n = Math.floor(a / d); return n ? `<b>About ${n} month${n > 1 ? 's' : ''}</b><p>${usd(a)} at ${usd(d)} a month would last through ${mName(addM(S.cur, n - 1), { month: 'long', year: 'numeric' })}.</p>` : 'That is more than you have in savings.'; }
function stepSave() {
  const g = id => cents($('#' + id)?.value), bad = ids => ids.some(i => $('#' + i) && Number.isNaN(g(i)));
  const E = 'Use numbers only, like 45 or 45.50.';
  if (S.step === 1) { if (bad(['s1', 's2'])) return err(E); S.savings = g('s1'); S.draw = g('s2'); if (S.draw > S.savings) return err('The monthly amount is more than your savings.'); }
  if (S.step === 2) { if (bad(cats().map(c => 't-' + c.id))) return err(E); if (!cats().some(c => $('#n-' + c.id).value.trim())) return err('Keep at least one category.'); S.cats = cats().map(c => ({ ...c, name: $('#n-' + c.id).value.trim(), target: g('t-' + c.id) })).filter(c => c.name); }
  if (S.step === 3) { if (bad(['g2', 'g3'])) return err(E); const name = $('#g1').value.trim(); if (name && !g('g2')) return err('Add the amount you need.'); if (!name && (g('g2') || g('g3'))) return err('Give the goal a name.'); S.goals = name ? [{ id: S.goals[0]?.id || uid(), name, target: g('g2'), start: g('g3'), star: true }] : []; }
  if (S.step === 4) {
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
    ${type === 'spend' ? `<p class="lab">Category and what’s left</p>${chips('cat', list, c)}<div id="nw" ${cat(c)?.giving ? 'hidden' : ''}><p class="lab">Need or want</p>${chips('need', [['need', 'Need'], ['want', 'Want']], t.need || S.last[c] || 'need')}</div>`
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
  sheet(form('Repeating item', `<label for="rn">Name</label><input type="text" id="rn" maxlength="40" value="${esc(r.name)}"><label for="ra">Amount</label>${money('ra', r.amt)}<p class="dim" style="margin-top:14px">Next added ${dName(`${r.next}-${p2(Math.min(r.day, lastDay(r.next)))}`)}. Changes don’t affect past entries.</p><button type="button" class="del" style="margin-top:8px" data-a="delrec" data-v="${id}">Stop repeating</button>`, 'Save', 'rec', `data-id="${id}"`));
}
function settings() {
  sheet(form('Settings', `<label for="sb">Savings balance now</label>${money('sb', savingsNow())}<label for="sd">Amount to use each month</label>${money('sd', S.draw)}<div class="note"><b>This budget lives only on this phone</b><p>Deleting the app or clearing Safari’s website data erases it for good.</p></div><button type="button" class="del" style="margin-top:16px" data-a="wipe1">Erase everything and start over</button><p class="dim sm" style="margin-top:10px">Bible verses are from the Berean Standard Bible, which is in the public domain.</p>`, 'Save', 'settings'));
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
    const r = S.rec.find(r => r.id === f.dataset.id), n = $('#rn').value.trim(), a = cents($('#ra').value);
    if (!n || !a) return err('Enter a name and an amount.'); r.name = n; r.amt = a; done('Saved');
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
  tab: v => { tab = v; render(); scrollTo(0, 0); }, add: () => txSheet(), close, assign: assignSheet, cat: catSheet, goal: goalSheet, rec: recSheet, settings, draw: () => drawSheet(),
  view: v => { view = v; render(); }, mon: v => { vm = addM(vm, +v); render(); }, tip: () => { tipN++; const y = scrollY; render(); scrollTo(0, y); },
  tx: v => { const t = S.tx.find(t => t.id === v); t.type === 'draw' ? drawSheet(t) : txSheet(t); },
  type: v => { const a = $('#amt').value; txSheet({}, v); $('#amt').value = a; warn(); },
  pick: (v, b) => { b.parentElement.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); if (b.parentElement.dataset.group === 'cat') { $('#nw').hidden = !!cat(v)?.giving; const n = S.last[v]; if (n) $('[data-group=need]').querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x.dataset.v === n)); } warn(); },
  deltx: v => remove('Entry deleted', () => S.tx = S.tx.filter(t => t.id !== v)),
  delrec: v => remove('It won’t repeat anymore', () => S.rec = S.rec.filter(r => r.id !== v)),
  delcat: v => remove('Category removed', () => { cat(v).gone = true; S.rec = S.rec.filter(r => r.cat !== v); if (S.A[S.cur]) S.A[S.cur][v] = Math.min(assigned(S.cur, v), spent(S.cur, v)); if (S.last.cat === v) delete S.last.cat; }),
  delgoal: v => { const g = goal(v), a = saved(g); remove(a ? `${usd(a)} is ready to assign` : 'Goal removed', () => { if (a) S.moves.push({ id: uid(), goal: v, amt: -a, date: today(), why: 'add' }); g.gone = true; g.star = false; const n = goals()[0]; if (n && !star()) n.star = true; }); },
  undo: () => { const u = toast.undo; $('#toast').classList.remove('on'); u?.(); },
  ms: () => sheet(`<div class="pad"><div class="row"><h2>Milestones</h2><button class="icon" data-a="close" aria-label="Close">${ic(I.x)}</button></div>${MS.map(([id, t]) => `<div class="li row ${S.ms[id] ? '' : 'dim'}" style="display:flex"><span>${t}</span><span class="sm">${S.ms[id] ? toDate(S.ms[id]).toLocaleDateString('en-US', { month: 'short', day: 'numeric' }) : 'Not yet'}</span></div>`).join('')}${verse(V.weary)}</div>`),
  review: v => review(v), donereview: () => { S.review = null; save(); close(); render(); },
  stepback: () => { S.step--; save(); render(); }, skip: () => { S.skip = true; render(); },
  addcat: () => { const keep = cats().map(c => [c, $('#n-' + c.id).value, cents($('#t-' + c.id).value) || 0]); keep.forEach(([c, n, t]) => { c.name = n; c.target = t; }); const c = { id: uid(), name: '', target: 0, giving: false }; S.cats.push(c); render(); $('#n-' + c.id).focus(); },
  wipe1: (v, b) => { b.textContent = 'Tap again to erase it all'; b.dataset.a = 'wipe2'; },
  wipe2: () => { const skip = S.skip; S = blank(); S.skip = skip; done('Erased'); },
  sample
};
document.addEventListener('click', e => { const b = e.target.closest('[data-a]'); if (b && !b.disabled) ACT[b.dataset.a](b.dataset.v, b); });
document.addEventListener('submit', e => { e.preventDefault(); FORMS[e.target.dataset.f](e.target); });
document.addEventListener('input', e => {
  const i = e.target.id;
  if (i.startsWith('a-')) remain(); else if (i === 'amt' || i === 'date') warn();
  else if (i === 'rep') { $('#repn').hidden = !e.target.checked; if (e.target.checked) $('#sheet').scrollTop = 9999; }
  else if (i === 'q') { q = e.target.value; $('#hl').innerHTML = histList(); }
  else if (i === 'tc') { trendCat = e.target.value; render(); $('#tc').focus(); }
  else if (i === 's1' || i === 's2') { S.savings = cents($('#s1').value) || 0; S.draw = cents($('#s2').value) || 0; $('#run').innerHTML = runNote(); }
});
$('#sheet').addEventListener('click', e => { if (e.target.id === 'sheet') close(); });
$('#sheet').addEventListener('close', () => { if (S.review && S.ready && $('#sheet').querySelector('[data-a=donereview]')) { S.review = null; save(); } });

function render() {
  const n = $('#nav'); n.hidden = !S.ready;
  $('#app').style.paddingBottom = S.ready ? '' : 0;
  if (!S.ready) { $('#app').innerHTML = setup(); scrollTo(0, 0); return; }
  $('#app').innerHTML = (S.sample ? '<div class="sample row"><span>These are sample numbers.</span><button class="lnk" data-a="wipe2">Start my own</button></div>' : '') + (saveFailed ? '<p class="sample red">This browser isn’t saving your changes. Turn off Private Browsing or free up space.</p>' : '') + SCREENS[tab]();
  n.innerHTML = `<div>${[['home', 'Home'], ['budget', 'Budget'], ['add'], ['goals', 'Goals'], ['back', 'Look back']].map(([k, t]) => t ? `<button data-a="tab" data-v="${k}" ${k === tab ? 'aria-current="page"' : ''}>${ic(I[k])}${t}</button>` : `<button class="add" data-a="add" aria-label="Add spending or money">${ic(I.add, 28)}</button>`).join('')}</div>`;
}

/* ---------- sample data ---------- */
function sample() {
  S = blank(); Object.assign(S, { ready: true, sample: true, savings: 420000, draw: 30000 });
  const [gv, fd, gs, sc] = S.cats; [gv.target, fd.target, gs.target, sc.target] = [4000, 18000, 9000, 6000];
  const now = mon(today()), day = +today().slice(8), g = { id: uid(), name: 'New laptop', target: 90000, start: 25000, star: true };
  S.goals = [g, { id: uid(), name: 'Mission trip', target: 60000, start: 8000 }];
  S.first = S.cur = addM(now, -3);
  const T = (m, d, type, amt, x) => { if (m < now || d <= day) S.tx.push({ id: uid(), type, amt, date: `${m}-${p2(d)}`, ...x }); };
  [0, 1, 2, 3].forEach(i => {
    const m = S.cur, k = [0, 9, -6, 4][i];
    T(m, 1, 'draw', 30000, {}); T(m, 1, 'in', 5000, { src: 'Family or gift' }); T(m, 1, 'in', 6000 + k * 100, { src: 'Odd job' });
    const s = suggest(pool()); S.A[m] = {}; cats().forEach(c => S.A[m][c.id] = s[c.id]); if (s.goal) S.moves.push({ id: uid(), goal: g.id, amt: s.goal, date: m + '-01', why: 'add' });
    T(m, 1, 'spend', 4000, { cat: gv.id }); T(m, 2, 'spend', 4200 + k * 60, { cat: fd.id, need: 'need' }); T(m, 3, 'spend', 3150, { cat: gs.id, need: 'need' });
    T(m, 6, 'spend', 1245, { cat: fd.id, need: 'want' }); T(m, 9, 'spend', 3999 + k * 50, { cat: sc.id, need: 'need' }); T(m, 13, 'spend', 3875 + k * 70, { cat: fd.id, need: 'need' }); T(m, 17, 'spend', 3320, { cat: gs.id, need: 'need' }); T(m, 21, 'spend', 1460, { cat: fd.id, need: 'want' });
    if (m < now) closeMonth();
  });
  S.review = null; for (let i = 0; i < 6; i++) { const d = new Date(); d.setDate(d.getDate() - 7 * i); S.weeks.push(week(d)); }
  tab = 'home'; save(); render(); scrollTo(0, 0);
}

/* ---------- start ---------- */
const wake = () => { catchUp(); if (!$('#sheet').open) { render(); if (S.ready && S.review) review(S.review); } };
document.addEventListener('visibilitychange', () => { if (!document.hidden && S.ready && !$('#sheet').open) wake(); });
addEventListener('storage', e => { if (e.key === KEY) { S = read() || blank(); if (!$('#sheet').open) render(); } });
wake();
if ('serviceWorker' in navigator && window.self === window.top && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
}
