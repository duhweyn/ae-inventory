const screen = document.getElementById('screen');
const layers = document.getElementById('layers');
const phone = document.getElementById('phone');
const PAGE_SIZE = 10;
const TABS = ['low', 'expired', 'ok'];
const MAX_WEEKS_BACK = 52;   // how far the week arrows on the Stock Summary go back

let user = null;          // signed-in account (set by auth.js)
let view = {};            // search text, filters and page of the current screen
let timers = [];
let closeTimer;           // finishes the closing animation of the overlays
const drawerOpen = new Set();   // drawer sections (reports, items) that stay open when the drawer is closed and reopened

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const round = n => Math.round(n * 1000) / 1000;   // stock keeps up to 3 decimals (0.25 L, 0.001 kg)
const isOwner = () => user && user.role === 'owner';
const canEdit = () => isOwner() || !!(user && user.staffCanEdit);   // the owner's setting, stored with the business
const go = path => { if (location.hash === '#' + path) render(); else location.hash = path; };

// Flashlight icon for the scanner (added here so icons.js stays unchanged).
ICONS.flash = '<svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path fill-rule="evenodd" d="M6 2h12v3H6zM6 6.5h12V9l-2 3v10H8V12L6 9zM12 13a1.4 1.4 0 1 0 0 2.8 1.4 1.4 0 0 0 0-2.8z"/></svg>';

// Remove the overlays at once.
const closeLayers = () => {
  clearTimeout(closeTimer);
  layers.classList.remove('closing');
  stopScan();
  layers.innerHTML = '';
};
// Close the overlays with their exit animation (drawer slides out, dialog and toast fade away).
function dismissLayers() {
  if (!layers.children.length || layers.classList.contains('closing')) return;
  if ($('.scanner', layers)) return closeLayers();   // the camera screen closes at once
  layers.classList.add('closing');
  closeTimer = setTimeout(closeLayers, 260);
}

/* ---------- dates and status ---------- */
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const date = iso => new Date(iso + 'T00:00:00');
const longDate = iso => iso ? `${date(iso).getDate()} ${MONTHS[date(iso).getMonth()]}, ${date(iso).getFullYear()}` : 'No expiry date';
const shortDate = iso => `${MONTHS[date(iso).getMonth()].slice(0, 3)} ${date(iso).getDate()}`;
const daysLeft = item => item.expiry ? Math.round((date(item.expiry) - date(todayIso())) / 864e5) : Infinity;

function flags(item) {
  const left = daysLeft(item);
  return {
    out: item.stock <= 0,
    low: item.stock > 0 && item.stock <= item.reorder,
    expired: left < 0,
    expiring: left >= 0 && left <= 3
  };
}
function statusNames(item) {
  const f = flags(item), names = [];
  if (f.out) names.push('Out of Stock');
  if (f.low) names.push('Low Stock');
  if (f.expired) names.push('Expired');
  if (f.expiring) names.push('Expiring');
  return names.length ? names : ['In Stock'];
}
const statusHtml = (item, sentence) => {
  let text = statusNames(item).join(' / ');
  if (sentence) text = text.replace('Out of Stock', 'Out of stock').replace('Low Stock', 'Low stock');
  const cls = text === 'In Stock' ? 'ok' : 'bad';
  return `<small class="${cls}">${text}</small>`;
};
const amount = item => `${item.stock} ${esc(item.unit)}`;

/* ---------- units ---------- */
// Standard units convert within their group (size in the group's base unit). Units are matched ignoring case.
const STANDARD_UNITS = { mg: ['mass', 0.001], g: ['mass', 1], kg: ['mass', 1000], ml: ['volume', 1], l: ['volume', 1000] };
// How many `to` there are in one `from` (kg -> g = 1000), or null when the two do not convert.
function unitFactor(from, to) {
  const a = STANDARD_UNITS[String(from || '').trim().toLowerCase()], b = STANDARD_UNITS[String(to || '').trim().toLowerCase()];
  if (!a || !b || a[0] !== b[0]) return null;
  return a[1] / b[1];
}
// Units an amount for this item can be entered in: its own unit, matching standard units, and its pack sizes.
// toItem = how many of the item's unit one of these is.
function unitChoices(item) {
  const list = [{ unit: item.unit, toItem: 1 }];
  ['mg', 'g', 'kg', 'mL', 'L'].forEach(u => {
    const f = unitFactor(u, item.unit);
    if (f !== null && u.toLowerCase() !== item.unit.toLowerCase()) list.push({ unit: u, toItem: f });
  });
  (item.packs || []).forEach(p => list.push({ unit: p.unit, toItem: p.size, pack: true }));
  return list;
}
const packText = item => (item.packs || []).map(p => `1 ${p.unit} = ${p.size} ${item.unit}`).join(', ');

/* ---------- shared pieces ---------- */
const logo = () => `<div class="logo"><img src="assets/logo.png" alt="AE Coffee &amp; Co. logo" onerror="this.parentNode.classList.add('missing');this.remove()"></div>`;
const brand = () => `<div class="brand">${logo()}<h2>AE Coffee &amp; Co.</h2><p>Inventory</p></div>`;

function shell(title, body, scan = true) {
  screen.innerHTML = `
    <header class="appbar">
      <button class="round" data-act="drawer" aria-label="Menu">${ICONS.menu}</button>
      <h1>${esc(title)}</h1>
      ${scan ? `<button class="round" data-act="scan" aria-label="Scan barcode">${ICONS.barcode}</button>` : ''}
    </header>
    <div class="content">${body}</div>`;
}

const searchBox = () => `<label class="card search" style="color:var(--gray)">${ICONS.search}<input type="search" data-search placeholder="Search" value="${esc(view.q)}"></label>`;

function dropdown(key, icon, label, allLabel, options) {
  const picked = view[key] || [];
  const isOpen = (view.open || []).includes(key);
  return `<div class="drop ${isOpen ? 'open' : ''}" data-drop="${key}">
    <button class="card drop-btn" data-act="toggle-drop" data-key="${key}"><i style="color:var(--gray)">${icon}</i><span>${label}</span><i style="color:var(--gray)">${ICONS.expand}</i></button>
    <div class="card menu">
      <label><input type="checkbox" data-filter="${key}" value="" ${picked.length ? '' : 'checked'}>${allLabel}</label>
      ${options.map(o => `<label><input type="checkbox" data-filter="${key}" value="${esc(o)}" ${picked.includes(o) ? 'checked' : ''}>${esc(o)}</label>`).join('')}
    </div></div>`;
}
const picked = (key, value) => !(view[key] || []).length || view[key].includes(value);
const matches = text => text.toLowerCase().includes((view.q || '').toLowerCase());

function paginate(list) {
  const pages = Math.max(1, Math.ceil(list.length / PAGE_SIZE));
  view.page = Math.min(view.page || 1, pages);
  const rows = list.slice((view.page - 1) * PAGE_SIZE, view.page * PAGE_SIZE);
  const pager = `<div class="pager">
    <button data-act="page" data-step="-1" aria-label="Previous page" ${view.page === 1 ? 'disabled' : ''}><i style="color:var(--gray)">${ICONS.prev}</i></button>
    <span>Page: <span class="num">${view.page}</span> of ${pages}</span>
    <button data-act="page" data-step="1" aria-label="Next page" ${view.page === pages ? 'disabled' : ''}><i class="flip" style="color:var(--gray)">${ICONS.prev}</i></button>
  </div>`;
  return { rows, pager };
}
const empty = text => `<div class="empty">${text}</div>`;

/* ---------- tap and hold to select (every list) ---------- */
// A row that can be selected: a hidden checkbox slides in at its left once selecting starts.
const sRow = (kind, key, inner, ok = true) =>
  ok ? `<div class="srow" data-sel="${kind}:${esc(key)}" aria-selected="false"><span class="cb" aria-hidden="true"></span>${inner}</div>` : inner;

ICONS.marquee = '<svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-dasharray="4 3" aria-hidden="true"><rect x="3" y="3" width="18" height="18" rx="4"/></svg>';
const NOUNS = { item: ['item', 'items'], category: ['category', 'categories'], audit: ['entry', 'entries'], employee: ['employee', 'employees'] };

function updateBar() {
  const bar = $('#selbar');
  if (!bar || !view.sel) return;
  const n = view.sel.size;
  $('.count', bar).textContent = `${n} item${n === 1 ? '' : 's'} selected`;
  $('[data-act=sel-delete]', bar).disabled = n === 0;
}
function showBar() {
  const bar = document.createElement('div');
  bar.id = 'selbar';
  bar.setAttribute('role', 'toolbar');
  bar.setAttribute('aria-label', 'Selection actions');
  bar.innerHTML = `<div class="count" aria-live="polite"></div><div class="btns">
    <button data-act="sel-delete" style="--c:var(--red)">${ICONS.trash}<span>DELETE</span></button>
    <button data-act="sel-all" style="--c:var(--gray)">${ICONS.marquee}<span>SELECT ALL</span></button>
    <button data-act="sel-cancel" style="--c:var(--gray)">${ICONS.close}<span>CANCEL</span></button></div>`;
  phone.append(bar);
  phone.classList.add('selecting');
  updateBar();
  void bar.offsetWidth;            // so the bar slides up instead of appearing
  bar.classList.add('show');
}
function startSelect(row) {
  hideUndo();   // the selection bar takes the bottom of the screen
  view.sel = new Set([row.dataset.sel]);
  $('.content').classList.add('selecting');
  row.classList.add('checked');
  row.setAttribute('aria-selected', 'true');
  showBar();
}
function endSelect(instant) {
  view.sel = undefined;
  phone.classList.remove('selecting');
  const content = $('.content');
  if (content) content.classList.remove('selecting');
  $$('.srow.checked').forEach(r => { r.classList.remove('checked'); r.setAttribute('aria-selected', 'false'); });
  const bar = $('#selbar');
  if (!bar) return;
  bar.removeAttribute('id');
  if (instant) return bar.remove();
  bar.classList.remove('show');
  setTimeout(() => bar.remove(), 320);
}
function toggleRow(row) {
  const on = !view.sel.has(row.dataset.sel);
  if (on) view.sel.add(row.dataset.sel); else view.sel.delete(row.dataset.sel);
  row.classList.toggle('checked', on);
  row.setAttribute('aria-selected', on);
  updateBar();
}
// Redrawing a screen (page, filter, search) keeps the selection.
function applySel() {
  const content = $('.content');
  if (!view.sel || !content) return;
  content.classList.add('selecting');
  $$('.srow', content).forEach(r => { const on = view.sel.has(r.dataset.sel); r.classList.toggle('checked', on); r.setAttribute('aria-selected', on); });
  updateBar();
}
async function deleteSelected() {
  if (!view.sel || !view.sel.size) return;
  const keys = [...view.sel];
  const kind = keys[0].split(':')[0];
  const ids = keys.map(k => k.slice(kind.length + 1));
  const noun = NOUNS[kind][ids.length === 1 ? 0 : 1];
  const warning = kind === 'employee' ? ` They will no longer be able to log in. Their changes stay in the audit trail.` : '';
  if (!confirm(`Delete ${ids.length === 1 ? 'this' : ids.length} ${noun}?${warning}`)) return;
  const skipped = [];
  let todo = ids, deletedIds = null;
  if (kind === 'category') todo = ids.filter(c => DB.items.some(i => i.category === c) ? !skipped.push(`${c} (still has items)`) : true);
  const bar = $('#selbar');
  if (bar) $$('button', bar).forEach(b => { b.disabled = true; });
  try {
    if (todo.length && kind === 'item') deletedIds = await DB.removeItems(todo);
    else if (todo.length && kind === 'audit') await DB.removeAudit(todo);
    else if (todo.length && kind === 'category') await DB.removeCategories(todo);
    else if (todo.length && kind === 'employee') await DB.staff('remove', { ids: todo });
  } catch (error) {
    console.error(error);
    if (bar) $$('button', bar).forEach(b => { b.disabled = false; });
    updateBar();
    return alert('Not deleted. ' + dbMessage(error));
  }
  endSelect();
  view.swap = '.rows';
  draw();
  if (skipped.length) alert('Not deleted: ' + skipped.join(', ') + '.');
  if (deletedIds) showUndo(deletedIds, `Deleted ${todo.length} ${NOUNS.item[todo.length === 1 ? 0 : 1]}`);
}

/* ---------- undo ---------- */
// After a change that goes into the audit trail, a bar at the bottom offers to undo it for a few seconds.
// The orange line shrinks to show how long the UNDO button stays. With ids = null it is just a short message.
const UNDO_MS = 6000;
let undoIds = null, undoTimer = null;
function hideUndo() {
  clearTimeout(undoTimer);
  undoIds = null;
  const bar = $('#undobar');
  if (!bar) return;
  bar.removeAttribute('id');
  bar.classList.remove('show');
  setTimeout(() => bar.remove(), 320);
}
function showUndo(ids, text, ms = ids && ids.length ? UNDO_MS : 2500) {
  hideUndo();
  undoIds = ids && ids.length ? ids : null;
  const bar = document.createElement('div');
  bar.id = 'undobar';
  bar.className = 'undobar';
  bar.setAttribute('role', 'status');
  bar.innerHTML = `<span class="undo-text">${esc(text)}</span>
    ${undoIds ? '<button data-act="undo-now">UNDO</button>' : ''}
    <i class="undo-time" style="animation-duration:${ms}ms"></i>`;
  phone.append(bar);
  void bar.offsetWidth;            // so the bar slides up instead of appearing
  bar.classList.add('show');
  undoTimer = setTimeout(hideUndo, ms);
}

// One audit entry, opened by tapping it. Shows what changed and, when allowed, a button to undo it.
function entryDialog(id) {
  const a = DB.audit.find(x => x.id === id);
  if (!a) return;
  const mine = a.whoId === user.id;
  const allowed = isOwner() || (mine && (canEdit() || a.kind === 'stock'));
  const restore = a.kind === 'deleted';
  let state = '';
  if (a.undoOf) state = 'This entry undid an earlier change.';
  else if (a.undoneBy) state = 'This change was undone.';
  else if (!allowed) state = mine ? 'You do not have permission to undo this change.' : 'Only the owner can undo other people\'s changes.';
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
  dialog(`<div class="entry">
    <h3>${esc(a.item)}</h3>
    ${kv('Change', esc(a.reason))}
    ${kv(a.kind === 'details' ? 'Fields' : 'Amount', changeValue(a))}
    ${a.note ? kv('Note', esc(a.note)) : ''}
    ${kv('By', esc(a.who))}
    ${kv('When', `${longDate(a.date)}, ${esc(a.time)}`)}
    ${state ? `<p class="note">${state}</p>` : ''}
    <p class="error" role="alert"></p>
    <div class="actions">
      ${state ? '' : `<button class="text-btn" data-act="entry-undo" data-id="${a.id}" data-done="${restore ? `${esc(a.item)} restored` : 'Change undone'}">${restore ? 'Restore item' : 'Undo'}</button>`}
      <button type="button" class="text-btn gray" data-act="close">Close</button>
    </div>
  </div>`);
}

// Runs a save. While it runs, the form's buttons are disabled; a failure is shown in the form's message line.
async function saving(form, task) {
  const buttons = $$('button', form);
  const message = $('.error', form);
  buttons.forEach(b => { b.disabled = true; });
  if (message) message.textContent = '';
  try {
    await task();
    return true;
  } catch (error) {
    console.error(error);
    if (message) message.textContent = dbMessage(error); else alert(dbMessage(error));
    return false;
  } finally {
    buttons.forEach(b => { b.disabled = false; });
  }
}

/* ---------- screens ---------- */
const floatField = (name, type, label, autocomplete, extra = '') =>
  `<div class="line-input"><input id="f-${name}" name="${name}" type="${type}" placeholder=" " autocomplete="${autocomplete}"><label for="f-${name}">${label}</label>${extra}</div>`;

function loginScreen() {
  user = null;
  hideUndo();
  drawerOpen.clear();   // a new sign-in starts with the drawer sections closed
  screen.innerHTML = `<div class="splash"><form data-form="login" novalidate>
    ${brand()}
    ${floatField('email', 'email', 'Email', 'username')}
    ${floatField('password', 'password', 'Password', 'current-password',
      `<button type="button" data-act="eye" aria-label="Show password" style="color:var(--gray)">${ICONS.eye}</button>`)}
    <div class="row"><label class="check"><input type="checkbox" name="remember" checked>Remember me</label><button type="button" class="link">Forgot password</button></div>
    <button class="primary">LOG IN</button>
    <div class="center"><button type="button" class="link">Create account</button></div>
    <p class="error center" role="alert"></p>
  </form></div>`;
}

function loadingScreen() {
  screen.innerHTML = `<div class="splash loading">${brand()}</div>`;
  timers.push(setTimeout(() => go('/summary'), 900));
}

// The table and the chart on the Stock Summary can swap places. The choice is remembered on this device.
const ORDER_KEY = 'ae-summary-order';
let summaryOrderNow = null;
function summaryOrder() {
  if (summaryOrderNow) return [...summaryOrderNow];
  try {
    const saved = (localStorage.getItem(ORDER_KEY) || '').split(',');
    if (saved.length === 2 && saved.includes('table') && saved.includes('chart')) return saved;
  } catch { }
  return ['table', 'chart'];
}
function moveSummaryCard(key, step) {
  const order = summaryOrder(), from = order.indexOf(key), to = from + step;
  if (from < 0 || to < 0 || to > 1) return false;
  [order[from], order[to]] = [order[to], order[from]];
  summaryOrderNow = order;
  try { localStorage.setItem(ORDER_KEY, order.join(',')); } catch { }
  return true;
}
const grip = (key, name) => `<div class="grip" role="button" tabindex="0" data-grip="${key}" aria-label="Move the ${name}. Drag it up or down, or use the arrow keys."><i></i></div>`;

function summaryScreen() {
  view.tab = view.tab || 'low';
  const groups = {
    low: DB.items.filter(i => flags(i).low || flags(i).out),
    expired: DB.items.filter(i => flags(i).expired || flags(i).expiring),
    ok: DB.items.filter(i => statusNames(i)[0] === 'In Stock')
  };
  const tab = (key, label, note, cls) => `<button class="${view.tab === key ? 'on' : ''}" data-act="tab" data-tab="${key}">${label}<b>${groups[key].length}</b><span class="${cls}">${note}</span></button>`;
  const shown = groups[view.tab].filter(i => picked('cats', i.category));
  const { rows, pager } = paginate(shown);

  // The 7 days on show: ending today, or 7 days earlier for each step back with the week arrows.
  const start = date(todayIso());
  start.setDate(start.getDate() - 6 - 7 * DB.week);
  const days = [...Array(7)].map((_, n) => { const d = new Date(start); d.setDate(d.getDate() + n); return d; });
  const label = d => `${d.getDate()} ${MONTHS[d.getMonth()].slice(0, 3)}`;
  const counts = Object.fromEntries(DB.chart.map(c => [c.day, c.changes]));
  const values = days.map(d => counts[localIso(d)] || 0);
  // The scale grows with the busiest day: 0-4, 0-8, 0-12 ...
  const top = Math.max(4, Math.ceil(Math.max(...values) / 4) * 4);
  const ticks = [4, 3, 2, 1, 0].map(k => k * top / 4);
  const x = n => 33 + n * 48, y = v => 132 - v * 124 / top;
  const points = values.map((v, n) => `${x(n)},${y(v)}`).join(' ');

  const cards = {
    table: `<div class="card" data-card="table">${grip('table', 'table')}
      <div class="tabs">
        ${tab('low', 'Low Stock', `${DB.items.filter(i => flags(i).out).length} out of stock`, 'bad')}
        ${tab('expired', 'Expired', `${DB.items.filter(i => flags(i).expiring).length} expiring`, 'bad')}
        ${tab('ok', 'In Stock', `of ${DB.items.length} item${DB.items.length === 1 ? '' : 's'}`, 'accent')}
        <i class="ink" style="transform:translateX(${TABS.indexOf(view.tab) * 100}%)"></i>
      </div>
      <div class="rows">${rows.map(i => sRow('item', i.id, `<button class="item" data-act="open-item" data-id="${i.id}"><div>${esc(i.name)}<small>${esc(i.category)}</small></div>
        <div class="end status">${amount(i)}${view.tab === 'ok' ? '' : statusHtml(i, true)}</div></button>`, false)).join('') || empty('No items')}</div>
      ${pager}
    </div>`,
    chart: `<div class="card chart" data-card="chart">${grip('chart', 'chart')}Stock changes
      <svg viewBox="0 0 340 185" role="img" aria-label="Stock changes per day">
        <defs><linearGradient id="fade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#d27d2d" stop-opacity=".45"/><stop offset="1" stop-color="#d27d2d" stop-opacity="0"/></linearGradient></defs>
        ${ticks.map(v => `<text x="0" y="${y(v) + 4}">${v}</text><line x1="20" x2="340" y1="${y(v)}" y2="${y(v)}" stroke="#bbb"/>`).join('')}
        <polygon points="${x(0)},132 ${points} ${x(6)},132" fill="url(#fade)"/>
        <polyline points="${points}" pathLength="1" fill="none" stroke="#d27d2d"/>
        ${values.map((v, n) => `<circle cx="${x(n)}" cy="${y(v)}" r="6" fill="#fff" stroke="#d27d2d"/>`).join('')}
        ${days.map((d, n) => `<text transform="translate(${x(n) + 8} 152) rotate(-35)" text-anchor="end">${label(d)}.</text>`).join('')}
      </svg>
    </div>`
  };
  shell('Stock Summary', `
    <div class="card week">
      <button data-act="week" data-step="1" aria-label="Previous week" ${DB.week >= MAX_WEEKS_BACK ? 'disabled' : ''}><i style="color:var(--gray)">${ICONS.prev}</i></button>
      <span>${label(days[0])} ${days[0].getFullYear()} - ${label(days[6])} ${days[6].getFullYear()}</span>
      <button data-act="week" data-step="-1" aria-label="Next week" ${DB.week <= 0 ? 'disabled' : ''}><i class="flip" style="color:var(--gray)">${ICONS.prev}</i></button>
    </div>
    ${dropdown('cats', ICONS.box, 'Categories', 'All Categories', DB.categories)}
    ${summaryOrder().map(key => cards[key]).join('')}`);

  // The tab underline slides from the tab that was open before to the new one.
  if (view.tabFrom && view.tabFrom !== view.tab) {
    const ink = $('.tabs .ink');
    ink.style.transition = 'none';
    ink.style.transform = `translateX(${TABS.indexOf(view.tabFrom) * 100}%)`;
    void ink.offsetWidth;
    ink.style.transition = '';
    ink.style.transform = `translateX(${TABS.indexOf(view.tab) * 100}%)`;
  }
  view.tabFrom = null;

}

function itemsScreen() {
  const list = DB.items.filter(i => matches(i.name) && picked('cats', i.category) &&
    (!(view.status || []).length || statusNames(i).some(s => view.status.includes(s))));
  const { rows, pager } = paginate(list);
  const row = i => {
    const main = `<button class="item" data-act="open-item" data-id="${i.id}"><div>${esc(i.name)}<small>${esc(i.category)}</small></div>
      <div class="end">${amount(i)}${statusHtml(i)}</div></button>`;
    return sRow('item', i.id, main, canEdit());
  };
  view.keys = canEdit() ? list.map(i => 'item:' + i.id) : [];
  shell('All Items', `
    ${searchBox()}
    <div class="drops">
      ${dropdown('cats', ICONS.box, 'Categories', 'All Categories', DB.categories)}
      ${dropdown('status', ICONS.status, 'Status', 'All Status', ['Out of Stock', 'Low Stock', 'In Stock', 'Expired', 'Expiring'])}
    </div>
    <div class="card">
      <div class="rows">
        ${canEdit() ? '<div class="addrow"><button class="text-btn" data-act="item-form">Add item</button></div>' : ''}
        ${rows.map(row).join('') || empty('No items found')}
      </div>${pager}
    </div>`);
}

function itemScreen(id) {
  const i = DB.item(id);
  if (!i) return go('/items');
  const kv = (k, v, cls = '') => `<div class="kv ${cls}"><span>${k}</span><span>${esc(v)}</span></div>`;
  const status = statusNames(i).join(' / ');
  const changes = DB.audit.filter(a => a.itemId === i.id).slice(0, 3);   // staff get only their own entries
  view.keys = isOwner() ? changes.map(a => 'audit:' + a.id) : [];
  shell(i.name, `
    <div class="card">
      <div class="stock">Current Stock<strong>${amount(i)}</strong><p class="${status === 'In Stock' ? 'accent' : 'bad'}">${status}</p></div>
      ${kv('Category', i.category)}
      ${kv('Reorder Level', i.reorder)}
      ${kv('Expiry', longDate(i.expiry), 'small-value')}
      ${kv('Barcode', i.barcode || 'None', 'small-value')}
      ${i.packs.length ? kv('Pack Sizes', packText(i), 'small-value') : ''}
      ${kv('Last Updated', longDate(i.updated))}
      <div class="kv btns"><button class="text-btn" data-act="adjust-item" data-id="${i.id}">Adjust</button>${canEdit() ? `<button class="text-btn" data-act="item-form" data-id="${i.id}">Edit</button>` : ''}</div>
    </div>
    <div class="card"><h3>${isOwner() ? 'Recent changes' : 'Your recent changes'}</h3><div class="rows">
      ${changes.map(a => changeRow(a, false)).join('') || empty('No changes yet')}
    </div></div>`);
}

function categoriesScreen() {
  const list = DB.categories.filter(matches);
  view.keys = canEdit() ? list.map(c => 'category:' + c) : [];
  const { rows, pager } = paginate(list);
  shell('Categories', `
    ${searchBox()}
    <div class="card"><div class="rows">
      ${canEdit() ? '<div class="addrow"><button class="text-btn" data-act="category-form">Add category</button></div>' : ''}
      ${rows.map(c => { const n = DB.items.filter(i => i.category === c).length; return sRow('category', c, `<div class="item slim"><span>${esc(c)}</span><span>${n} item${n === 1 ? '' : 's'}</span></div>`, canEdit()); }).join('') || empty('No categories found')}
    </div>${pager}</div>`);
}

// What changed, for the right-hand side of an audit row.
const FIELD_NAMES = { name: 'Name', category_id: 'Category', expiry: 'Expiry', barcode: 'Barcode', pack_sizes: 'Pack sizes' };
function changeValue(a) {
  if (a.kind === 'reorder') return `${a.from} → ${a.to}`;
  if (a.kind === 'details') return esc(Object.keys(a.changes).map(k => FIELD_NAMES[k] || k).join(', '));
  if (a.kind === 'unit') { const [was, now] = a.changes.unit || ['', a.unit]; return `${a.from} ${esc(was)} → ${a.to} ${esc(now)}`; }
  return `${a.from} → ${a.to} ${esc(a.unit)}`;
}
// One audit entry. Tapping it opens the entry, where it can be undone. Only the owner can select entries to delete them.
function changeRow(a, withItem) {
  const top = withItem ? `${esc(a.item)}<small>${esc(a.reason)}</small>` : esc(a.reason);
  return sRow('audit', a.id, `<button class="item" data-act="entry" data-id="${a.id}"><div>${top}<small>${esc(a.who)} - ${shortDate(a.date)}</small></div>
    <div class="end">${changeValue(a)}${a.undoneBy ? '<small>Undone</small>' : ''}</div></button>`, isOwner());
}

function auditScreen() {
  const names = DB.employees.map(e => e.name);
  const list = DB.audit.filter(a => matches(`${a.item} ${a.reason} ${a.who}`) &&
    (!(view.people || []).length || view.people.some(n => n.split(' ')[0] === a.who)));
  view.keys = isOwner() ? list.map(a => 'audit:' + a.id) : [];
  const { rows, pager } = paginate(list);
  // Staff see only their own changes (the database only sends those), so there is no employee filter for them.
  shell('Audit Trail', `
    ${searchBox()}
    ${isOwner() ? dropdown('people', ICONS.person, 'Employees', 'All Employees', names) : '<p class="note">Showing your changes only.</p>'}
    <div class="card"><div class="rows">
      ${rows.map(a => changeRow(a, true)).join('') || empty('No entries found')}
    </div>${pager}</div>`);
}

function employeesScreen() {
  view.keys = DB.employees.filter(e => !e.me).map(e => 'employee:' + e.id);
  const { rows, pager } = paginate(DB.employees);
  shell('Employees', `<div class="card"><div class="rows">
    <div class="addrow"><button class="text-btn" data-act="employee-form">Add employee</button></div>
    ${rows.map(e => sRow('employee', e.id, `<button class="item" data-act="open-employee" data-id="${e.id}"><div>${esc(e.name)}<small>${esc(e.username)}</small></div><div class="end ${e.active ? '' : 'bad'}">${esc(e.me ? 'Owner (you)' : e.role)}</div></button>`, !e.me)).join('')}
  </div>${pager}</div>
  <div class="card form"><label class="check field"><input type="checkbox" data-staff-editing ${user.staffCanEdit ? 'checked' : ''}>Staff can add, edit and delete items</label>
    <p class="note">When this is off, staff can still adjust stock and scan barcodes.</p><p class="error" role="alert" id="staff-edit-error"></p></div>
  <div class="card form"><p class="note" style="padding-left:10px">A daily email at 8:00 AM lists items that are out, low, expired or expiring. Tap a person above to choose who gets it.</p>
    <div class="actions"><button class="text-btn" data-act="test-alert">Send me a test email</button></div></div>`);
}

// One employee: details, and the owner's tools for that person.
function employeeDialog(id) {
  const e = DB.employees.find(x => x.id === id);
  if (!e) return;
  const kv = (k, v) => `<div class="kv"><span>${k}</span><span>${v}</span></div>`;
  dialog(`<div class="entry" data-employee="${esc(e.id)}">
    <h3>${esc(e.name)}</h3>
    ${kv('Username', esc(e.username))}
    ${kv('Role', esc(e.role))}
    ${kv('Email', '<span id="emp-email">…</span>')}
    ${kv('Last login', '<span id="emp-login">…</span>')}
    <label class="check field"><input type="checkbox" data-alerts="${esc(e.id)}" ${e.alerts ? 'checked' : ''}>Email stock alerts every morning</label>
    <p class="error" role="alert"></p>
    ${e.me ? '<p class="note">This is you. Change your own login in Account.</p>' : `<div class="actions">
      <button class="text-btn" data-act="employee-active" data-id="${esc(e.id)}" data-on="${e.active ? '' : '1'}">${e.active ? 'Deactivate' : 'Reactivate'}</button>
      <button class="text-btn" data-act="employee-password" data-id="${esc(e.id)}">Reset password</button>
      <button class="text-btn red" data-act="employee-remove" data-id="${esc(e.id)}">Remove</button>
    </div>`}
    <div class="actions"><button type="button" class="text-btn gray" data-act="close">Close</button></div>
  </div>`);
  if (e.me) { $('#emp-email', layers).textContent = user.email; $('#emp-login', layers).textContent = 'Now'; return; }
  DB.staff('info', { id: e.id }, false).then(info => {
    const email = $('#emp-email', layers), login = $('#emp-login', layers);
    if (!email || email.closest('[data-employee]').dataset.employee !== e.id) return;
    email.textContent = info.email || '';
    login.textContent = info.last_sign_in_at ? new Date(info.last_sign_in_at).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' }) : 'Never';
  }).catch(error => {
    console.error(error);
    const email = $('#emp-email', layers);
    if (email) { email.textContent = '-'; $('#emp-login', layers).textContent = '-'; }
  });
}

function passwordDialog(id) {
  const e = DB.employees.find(x => x.id === id);
  if (!e) return;
  dialog(`<form data-form="staffpassword" data-id="${esc(e.id)}">
    <p class="note">Choose a new password for ${esc(e.name)}. Tell them in person; they can change it in Account.</p>
    ${field('New Password', 'password', 'type="password" autocomplete="new-password" minlength="8"', true)}
    ${field('Confirm Password', 'confirm', 'type="password" autocomplete="new-password" minlength="8"', true)}
    <p class="error" role="alert"></p>
    ${saveCancel()}
  </form>`);
}

const field = (label, name, attrs = '', required = false) =>
  `<label class="field"><span>${label}${required ? ' <em>*</em>' : ''}</span><input name="${name}" ${attrs} ${required ? 'required' : ''}></label>`;
const saveCancel = (cancel = 'close') =>
  `<div class="actions"><button class="text-btn">Save</button><button type="button" class="text-btn gray" data-act="${cancel}">Cancel</button></div>`;

function accountScreen() {
  shell('Account', `<div class="card form">
    <form data-form="account">
      ${field('Business Name', 'business', `value="${esc(user.business)}" ${isOwner() ? '' : 'readonly'}`, true)}
      ${field('Email', 'email', `type="email" value="${esc(user.email)}"`, true)}
      ${field('New Password', 'password', 'type="password" autocomplete="new-password" placeholder="Leave blank to keep it" minlength="8"')}
      <p class="error" role="alert"></p>
      ${saveCancel('back')}
    </form>
    <div class="danger tight"><div>Download My Data<p>${isOwner() ? 'Items, audit trail and employees as spreadsheet files.' : 'Items and your changes as spreadsheet files.'}</p></div>
      <button class="text-btn" data-act="export-dialog">Download</button></div>
    <div class="danger tight"><div>Delete Account<p>This will permanently delete your account and all its data.</p></div>
      <button class="text-btn red" data-act="delete-account">Delete</button></div>
  </div>`, false);
}

/* ---------- overlays ---------- */
function openLayer(html, cls) {
  clearTimeout(closeTimer);
  layers.classList.remove('closing');
  stopScan();
  layers.innerHTML = `<div class="layer ${cls}" data-backdrop>${html}</div>`;
}
const dialog = html => openLayer(`<div class="dialog form">${html}</div>`, 'center-layer');

// The drawer is built once. Its sections open and close in place, so they can animate.
// Which sections are open is remembered in drawerOpen, so they are still open the next time the drawer opens.
function drawer() {
  const here = location.hash.slice(1);
  const section = (key, icon, label, links) => {
    const open = drawerOpen.has(key);
    return `
    <div class="sec ${open ? 'open' : ''}" data-sec="${key}">
      <button class="nav" data-act="section" data-key="${key}" aria-expanded="${open}"><i style="color:var(--orange)">${icon}</i><span>${label}</span><i class="chev" style="color:var(--gray)">${ICONS.expand}</i></button>
      <div class="subs"><div class="subs-in">
        ${links.map(([path, text]) => `<button class="sub ${here === path ? 'on' : ''}" data-act="nav" data-path="${path}">${text}</button>`).join('')}
      </div></div>
    </div>`;
  };
  openLayer(`<nav class="drawer" style="position:relative">
    <button class="user" data-act="section" data-key="user" aria-expanded="false">${ICONS.avatar}<div>${isOwner() ? 'Owner' : 'Staff'}<small>${esc(user.first)}</small></div><i class="chev" style="color:var(--gray)">${ICONS.expand}</i></button>
    <div class="card account-menu"><button data-act="nav" data-path="/account">Account</button><button data-act="nav" data-path="/login">Sign Out</button></div>
    ${section('reports', ICONS.reports, 'Reports', [['/summary', 'Stock Summary'], ['/audit', 'Audit Trail']])}
    ${section('items', ICONS.box, 'Items', [['/items', 'All Items'], ['/categories', 'Categories']])}
    ${isOwner() ? `<button class="nav" data-act="nav" data-path="/employees"><i style="color:var(--orange)">${ICONS.badge}</i><span>Employees</span></button>` : ''}
  </nav>`, '');
}

/* ---------- barcode scanner (Quagga2) ---------- */
let scanRun = 0;                      // changes whenever the current scan is cancelled
let cameraQueue = Promise.resolve();  // starts and stops the camera one step at a time
let cameraOn = false;
let onRead = null;
let torchOn = false;                  // the flashlight is switched off whenever the camera stops

function stopScan() {
  scanRun++;
  torchOn = false;
  cameraQueue = cameraQueue.then(async () => {
    if (!cameraOn) return;
    cameraOn = false;
    Quagga.offDetected(onRead);
    await Quagga.stop();
  }).catch(console.error);
}

// The video track of the running camera (it is the one that has the flashlight).
function cameraTrack() {
  const video = $('#camera video', layers);
  const stream = video && video.srcObject;
  return stream && stream.getVideoTracks ? stream.getVideoTracks()[0] : null;
}
const hasTorch = track => !!(track && track.getCapabilities && track.getCapabilities().torch);

async function toggleTorch(button) {
  const message = $('#scan-message', layers);
  const track = cameraTrack();
  if (!hasTorch(track)) {
    if (message) message.textContent = 'Flashlight is not available on this device or browser.';
    return;
  }
  try {
    await track.applyConstraints({ advanced: [{ torch: !torchOn }] });
    torchOn = !torchOn;
    button.classList.toggle('on', torchOn);
    button.setAttribute('aria-pressed', torchOn);
  } catch (error) {
    console.error(error);
    if (message) message.textContent = 'Could not switch the flashlight.';
  }
}

function startCamera() {
  const run = scanRun;
  const say = text => { if (run === scanRun && $('#scan-message', layers)) $('#scan-message', layers).textContent = text; };
  if (!window.Quagga) return say('The scanner did not load. Check your internet connection.');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return say('Camera needs the https:// site. Type the barcode instead.');

  cameraQueue = cameraQueue.then(() => new Promise(done => {
    if (run !== scanRun) return done();
    say('Starting camera…');
    Quagga.init({
      inputStream: {
        type: 'LiveStream',
        target: $('#camera', layers),
        constraints: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
      },
      locator: { patchSize: 'medium', halfSample: true },
      decoder: { readers: ['ean_reader', 'ean_8_reader', 'upc_reader', 'upc_e_reader'] },
      locate: true
    }, error => {
      if (error) {
        console.error(error);
        say('Camera not available. Allow camera access, or type the barcode.');
        return done();
      }
      cameraOn = true;
      if (run !== scanRun) return done();   // closed while starting; the queued stop releases it
      let last = '', count = 0;
      onRead = result => {
        if (run !== scanRun) return;
        const code = result.codeResult.code;
        count = code === last ? count + 1 : 1;
        last = code;
        if (count >= 3) handleBarcode(code);  // three equal reads in a row avoids misreads
      };
      Quagga.onDetected(onRead);
      Quagga.start();
      // Dim the flashlight button when this camera has no flashlight (for example on iPhones).
      const torch = $('.torch', layers);
      if (torch && !hasTorch(cameraTrack())) torch.classList.add('na');
      say('Point the camera at a barcode');
      done();
    });
  })).catch(error => { console.error(error); say('Camera not available. Type the barcode instead.'); });
}

// UPC-A can be read as 12 digits or as 13 with a leading zero.
const sameBarcode = (a, b) => a.replace(/^0+/, '') === b.replace(/^0+/, '');

function handleBarcode(code) {
  stopScan();
  if (navigator.vibrate) navigator.vibrate(100);
  const item = DB.items.find(i => i.barcode && sameBarcode(i.barcode, code));
  if (item) return adjustPanel(item.id);
  if (canEdit()) return itemForm(null, code);
  $('#scan-message', layers).textContent = `No item has barcode ${code}. Ask the owner to add it.`;
}

function scanner() {
  clearTimeout(closeTimer);
  layers.classList.remove('closing');
  stopScan();
  layers.innerHTML = `<div class="scanner">
    <div id="camera"></div>
    <button class="close" data-act="close" aria-label="Close">${ICONS.close}</button>
    <button class="torch" data-act="torch" aria-label="Flashlight" aria-pressed="false">${ICONS.flash}</button>
    <div class="frame"><i></i><i></i><i></i><i></i></div>
    <div class="scan-text"><p id="scan-message" role="status">Point the camera at a barcode</p>
      <button class="text-btn" data-act="type-barcode">Type barcode</button></div>
    ${canEdit() ? '<div class="manual"><button class="text-btn" data-act="item-form">Add item manually</button></div>' : ''}
  </div>`;
  startCamera();
}

let adjusting = null;   // { id, mode, unit, toItem }: the amount is typed in `unit`, which is `toItem` of the item's unit
function adjustPanel(id) {
  const item = DB.item(id) || DB.items[0];
  if (!item) return;
  adjusting = { id: item.id, mode: 'add', unit: item.unit, toItem: 1 };
  const choices = unitChoices(item);
  layers.insertAdjacentHTML('beforeend', `<div class="layer bottom" data-backdrop style="z-index:11">
    <form class="sheet" data-form="adjust">
      <div class="pad">${esc(item.name)}<div style="color:var(--gray)">Current Stock: ${amount(item)}</div></div>
      <div class="modes">
        <button type="button" class="on" data-act="mode" data-mode="add">ADD</button>
        <button type="button" class="remove" data-act="mode" data-mode="remove">REMOVE</button>
        <button type="button" data-act="mode" data-mode="set">SET TO</button>
      </div>
      <div class="qty">
        <button type="button" data-act="step" data-step="-1" aria-label="Decrease" style="color:var(--gray)">${ICONS.minus}</button>
        <input name="qty" inputmode="decimal" value="0" aria-label="Quantity">
        <button type="button" data-act="step" data-step="1" aria-label="Increase" style="color:var(--gray)">${ICONS.plus}</button>
      </div>
      ${choices.length > 1 ? `<div class="chips adjust-units" role="group" aria-label="Amount in">${choices.map((c, n) =>
        `<button type="button" class="chip ${n ? '' : 'on'}" data-act="adjust-unit" data-unit="${esc(c.unit)}" data-to-item="${c.toItem}" aria-pressed="${!n}">${esc(c.unit)}${c.pack ? ` <small>(${c.toItem} ${esc(item.unit)})</small>` : ''}</button>`).join('')}</div>` : ''}
      <div class="pad">
        ${field('Reason', 'reason', 'value="Restock"')}
        ${field('Note', 'note')}
        <p class="accent" id="new-stock" style="margin-bottom:20px"></p>
        <p class="error" role="alert"></p>
        ${saveCancel()}
      </div>
    </form></div>`);
  updateNewStock();
}
// The typed amount, converted to the item's unit.
function typedAmount() {
  const qty = Number($('[name=qty]', layers).value);
  return Number.isFinite(qty) && qty >= 0 ? round(qty * adjusting.toItem) : null;
}
function newStock() {
  const qty = typedAmount();
  const item = DB.item(adjusting.id);
  if (qty === null) return null;
  const result = adjusting.mode === 'add' ? item.stock + qty : adjusting.mode === 'remove' ? item.stock - qty : qty;
  return result < 0 ? null : round(result);
}
function updateNewStock() {
  const value = newStock();
  const item = DB.item(adjusting.id);
  const typed = $('[name=qty]', layers).value;
  const converted = adjusting.toItem !== 1 && typedAmount() !== null ? ` (${typed} ${adjusting.unit} = ${typedAmount()} ${item.unit})` : '';
  $('#new-stock', layers).textContent = value === null ? 'New stock: not possible' : `New stock: ${value} ${item.unit}${converted}`;
}

function itemForm(id, barcode) {
  const i = id ? DB.item(id) : null;
  const val = (key, sample) => i ? `value="${esc(i[key])}"` : `placeholder="${sample}"`;
  dialog(`<form data-form="item" data-id="${i ? i.id : ''}">
    ${field('Name', 'name', val('name', 'Fresh Milk'), true)}
    <label class="field"><span>Category <em>*</em></span><select name="category" required>${DB.categories.map(c => `<option ${i && i.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
    ${field('Current Stock', 'stock', 'type="number" min="0" step="any" ' + val('stock', '3'), true)}
    ${field('Unit', 'unit', val('unit', 'L'), true)}
    ${field('Reorder Level', 'reorder', 'type="number" min="0" step="any" ' + val('reorder', '10'))}
    ${field('Expiry Date', 'expiry', `type="date" value="${i ? esc(i.expiry) : ''}"`)}
    <label class="check field"><input type="checkbox" name="noExpiry" ${i && !i.expiry ? 'checked' : ''}>No expiry date</label>
    ${field('Barcode', 'barcode', 'inputmode="numeric" ' + (barcode ? `value="${esc(barcode)}"` : val('barcode', '4800010000011')))}
    ${saveCancel()}
  </form>`);
  syncExpiry();
}
function syncExpiry() {
  const box = $('[name=noExpiry]', layers);
  if (box) $('[name=expiry]', layers).disabled = box.checked;
}

function employeeForm() {
  dialog(`<form data-form="employee">
    ${field('Full Name', 'name', 'placeholder="Dwayne Basterechia"', true)}
    ${field('Username', 'username', 'placeholder="dwaynedaboss" autocapitalize="none" autocomplete="off" maxlength="30"', true)}
    ${field('Email', 'email', 'type="email" placeholder="name@example.com"', true)}
    ${field('Password', 'password', 'type="password" autocomplete="new-password" minlength="8"', true)}
    ${field('Confirm Password', 'confirm', 'type="password" autocomplete="new-password" minlength="8"', true)}
    <label class="field"><span>Role <em>*</em></span><select name="role" required><option value="">Role</option><option>Staff</option><option>Owner</option></select></label>
    <p class="error" role="alert"></p>
    ${saveCancel()}
  </form>`);
}
// What deleting an account does depends on who is deleting it.
function deleteAccountDialog() {
  const others = DB.employees.filter(e => !e.me);
  const coOwner = others.some(e => e.owner && e.active);
  let what;
  if (!isOwner()) what = 'Your login will be deleted. The business and its data stay, and your past changes remain in the audit trail under your name.';
  else if (coOwner) what = 'Your login will be deleted. The business stays and the other owner keeps full access.';
  else what = `This permanently deletes ${esc(user.business)}: every item, category and audit entry${others.length ? `, and the ${others.length} employee login${others.length === 1 ? '' : 's'}` : ''}. It cannot be undone.`;
  dialog(`<form data-form="deleteaccount">
    <h3 style="padding:5px 10px">Delete account?</h3>
    <p class="note">${what}</p>
    <div class="actions" style="justify-content:flex-start"><button type="button" class="text-btn" data-act="export-dialog">Download my data first</button></div>
    ${field('Type DELETE to confirm', 'confirm', 'autocomplete="off" autocapitalize="characters" placeholder="DELETE"', true)}
    <p class="error" role="alert"></p>
    <div class="actions"><button class="text-btn red">Delete</button><button type="button" class="text-btn gray" data-act="close">Cancel</button></div>
  </form>`);
}
function categoryForm() {
  dialog(`<form data-form="category">${field('Category Name', 'name', 'placeholder="Dairy"', true)}<p class="error" role="alert"></p>${saveCancel()}</form>`);
}

/* ---------- events ---------- */
const actions = {
  eye(el) {
    const input = $('[name=password]');
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    el.innerHTML = show ? ICONS.eyeoff : ICONS.eye;
    el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  },
  drawer: () => drawer(),
  section(el) {
    // Open or close in place, so the chevron turns and the links slide open.
    const key = el.dataset.key;
    const box = key === 'user' ? el : el.closest('.sec');
    const open = box.classList.toggle('open');
    el.setAttribute('aria-expanded', open);
    // Remember the Reports and Items sections (not the account menu) for the next time the drawer opens.
    if (key !== 'user') { if (open) drawerOpen.add(key); else drawerOpen.delete(key); }
  },
  // Keep the drawer on screen: the screen change dissolves it together with the old screen.
  nav: el => go(el.dataset.path),
  close: dismissLayers,
  back: () => history.back(),
  'toggle-drop'(el) {
    // Dropdowns open and close in place (both can stay open, as in Figma).
    const key = el.dataset.key;
    const open = new Set(view.open || []);
    if (open.has(key)) open.delete(key); else open.add(key);
    view.open = [...open];
    el.closest('.drop').classList.toggle('open', open.has(key));
  },
  async week(el) {
    const next = DB.week + Number(el.dataset.step);
    if (next < 0 || next > MAX_WEEKS_BACK) return;
    try { await DB.setWeek(next); } catch (error) { console.error(error); return alert('Could not load that week. ' + dbMessage(error)); }
    draw();
  },
  tab(el) { view.tabFrom = view.tab; view.tab = el.dataset.tab; view.page = 1; view.swap = '.rows'; draw(); },
  page(el) { view.page += Number(el.dataset.step); view.swap = '.rows'; draw(); },
  'open-item': el => go('/item/' + el.dataset.id),
  'sel-delete': deleteSelected,
  'sel-all'() {
    view.sel = new Set(view.keys);
    applySel();
  },
  'sel-cancel': () => endSelect(),
  'item-form': el => itemForm(el.dataset.id),
  'adjust-item': el => adjustPanel(el.dataset.id),
  async 'test-alert'(el) {
    el.disabled = true;
    try { const r = await DB.testAlert(); showUndo(null, r && r.sent ? `Test email sent to ${r.to}` : 'No email was sent'); }
    catch (error) { console.error(error); alert('Could not send. ' + dbMessage(error)); }
    el.disabled = false;
  },
  'open-employee': el => employeeDialog(el.dataset.id),
  'employee-password': el => passwordDialog(el.dataset.id),
  async 'employee-active'(el) {
    const box = el.closest('.dialog'), on = !!el.dataset.on;
    $$('button', box).forEach(b => { b.disabled = true; });
    try { await DB.staff('set_active', { id: el.dataset.id, active: on }); }
    catch (error) {
      console.error(error);
      $$('button', box).forEach(b => { b.disabled = false; });
      $('.error', box).textContent = dbMessage(error);
      return;
    }
    dismissLayers(); draw();
    showUndo(null, on ? 'Employee can log in again' : 'Employee deactivated');
  },
  async 'employee-remove'(el) {
    if (!confirm('Delete this employee? They will no longer be able to log in. Their changes stay in the audit trail.')) return;
    const box = el.closest('.dialog');
    $$('button', box).forEach(b => { b.disabled = true; });
    try { await DB.staff('remove', { ids: [el.dataset.id] }); }
    catch (error) {
      console.error(error);
      $$('button', box).forEach(b => { b.disabled = false; });
      $('.error', box).textContent = dbMessage(error);
      return;
    }
    dismissLayers(); draw();
    showUndo(null, 'Employee deleted');
  },
  'category-form': categoryForm,
  'employee-form': employeeForm,
  scan: scanner,
  torch: toggleTorch,
  'type-barcode'() {
    const code = (prompt('Barcode number') || '').replace(/\D/g, '');
    if (code) handleBarcode(code);
  },
  mode(el) {
    adjusting.mode = el.dataset.mode;
    $$('.modes button', layers).forEach(b => b.classList.toggle('on', b === el));
    updateNewStock();
  },
  step(el) {
    const input = $('[name=qty]', layers);
    input.value = Math.max(0, round((Number(input.value) || 0) + Number(el.dataset.step)));
    updateNewStock();
  },
  // Adjust panel: which unit the amount is typed in.
  'adjust-unit'(el) {
    adjusting.unit = el.dataset.unit;
    adjusting.toItem = Number(el.dataset.toItem);
    $$('.adjust-units .chip', layers).forEach(c => { const on = c === el; c.classList.toggle('on', on); c.setAttribute('aria-pressed', on); });
    updateNewStock();
  },
  entry: el => entryDialog(Number(el.dataset.id)),
  async 'entry-undo'(el) {
    const box = el.closest('.dialog');
    el.disabled = true;
    $('.error', box).textContent = '';
    try {
      await DB.undo([Number(el.dataset.id)]);
    } catch (error) {
      console.error(error);
      el.disabled = false;
      $('.error', box).textContent = dbMessage(error);
      return;
    }
    dismissLayers(); draw();
    showUndo(null, el.dataset.done);
  },
  async 'undo-now'() {
    const bar = $('#undobar');
    if (!bar || !undoIds) return;
    const ids = undoIds;
    undoIds = null;
    bar.classList.add('busy');
    $('.undo-text', bar).textContent = 'Undoing…';
    try {
      await DB.undo(ids);
    } catch (error) {
      console.error(error);
      return showUndo(null, 'Could not undo. ' + dbMessage(error), 5000);
    }
    draw();
    showUndo(null, 'Change undone');
  },
  'delete-account': deleteAccountDialog
};

const submits = {
  login() {},   // replaced by auth.js (Supabase sign-in)
  async item(form, data) {
    const values = {
      name: data.name.trim(), category: data.category, unit: data.unit.trim(), barcode: data.barcode.trim(),
      stock: Number(data.stock), reorder: Number(data.reorder) || 0,
      expiry: data.noExpiry ? '' : data.expiry || ''
    };
    if (!values.name || !values.unit) return;
    // units.js adds the pack sizes and, when the unit changed and the numbers were converted, the conversion factor.
    values.packs = data.packs || (form.dataset.id && DB.item(form.dataset.id) ? DB.item(form.dataset.id).packs : []);
    let ids;
    if (!await saving(form, async () => { ids = await DB.saveItem(form.dataset.id, values, data.unitFactor || null); })) return;
    dismissLayers(); draw();
    showUndo(ids, form.dataset.id ? `Saved ${values.name}` : `Added ${values.name}`);
  },
  async adjust(form, data) {
    const value = newStock();
    if (value === null) { $('.error', form).textContent = 'Enter a quantity that does not make the stock negative.'; return; }
    const item = DB.item(adjusting.id), before = item.stock;
    if (value === before) { $('.error', form).textContent = 'Enter an amount first. The stock would not change.'; return; }
    // An amount typed in another unit is kept in the note: "2 crate" (= 24 L).
    const typed = adjusting.toItem !== 1 ? `${$('[name=qty]', form).value} ${adjusting.unit}` : '';
    const note = [typed, data.note.trim()].filter(Boolean).join(' · ');
    let ids;
    if (!await saving(form, async () => { ids = await DB.adjust(adjusting.id, value, data.reason.trim() || 'Adjustment', note); })) return;
    dismissLayers(); draw();
    showUndo(ids, `${item.name}: ${before} → ${value} ${item.unit}`);
  },
  async employee(form, data) {
    const message = $('.error', form);
    if (data.password.length < 8) { message.textContent = 'Password must be at least 8 characters.'; return; }
    if (data.password !== data.confirm) { message.textContent = 'Passwords do not match.'; return; }
    if (await saving(form, () => DB.staff('create', {
      full_name: data.name, username: data.username, email: data.email, password: data.password, role: data.role }))) {
      dismissLayers(); draw();
      showUndo(null, `${data.name.trim()} added`);
    }
  },
  async staffpassword(form, data) {
    const message = $('.error', form);
    if (data.password.length < 8) { message.textContent = 'Password must be at least 8 characters.'; return; }
    if (data.password !== data.confirm) { message.textContent = 'Passwords do not match.'; return; }
    if (await saving(form, () => DB.staff('reset_password', { id: form.dataset.id, password: data.password }, false))) {
      dismissLayers();
      showUndo(null, 'Password changed');
    }
  },
  async deleteaccount(form, data) {
    if (data.confirm.trim().toUpperCase() !== 'DELETE') { $('.error', form).textContent = 'Type DELETE to confirm.'; return; }
    let result;
    if (!await saving(form, async () => { result = await DB.deleteAccount(); })) return;
    dismissLayers();
    try { await sb.auth.signOut({ scope: 'local' }); } catch { }
    go('/login');
    setTimeout(() => alert(result && result.deleted === 'business' ? 'Your business and account were deleted.' : 'Your account was deleted.'), 300);
  },
  async category(form, data) {
    const name = data.name.trim();
    if (!name || DB.categories.some(c => c.toLowerCase() === name.toLowerCase())) { $('.error', form).textContent = 'Enter a new category name.'; return; }
    if (await saving(form, () => DB.addCategory(name))) { dismissLayers(); draw(); }
  },
  async account(form, data) {
    const business = data.business.trim(), email = data.email.trim().toLowerCase(), password = data.password;
    const message = $('.error', form);
    if (password && password.length < 8) { message.textContent = 'Password must be at least 8 characters.'; return; }
    let note = '';
    const ok = await saving(form, async () => {
      if (isOwner() && business !== user.business) await DB.renameBusiness(business);
      const changes = {};
      if (email !== user.email) changes.email = email;
      if (password) changes.password = password;
      if (Object.keys(changes).length) {
        const { error } = await sb.auth.updateUser(changes);
        if (error) throw error;
        // Supabase keeps the old email until the link sent to the new address is opened.
        if (changes.email) note = `Open the link sent to ${email} to finish changing your email.`;
      }
    });
    if (!ok) return;
    if (note) { message.style.color = 'var(--orange)'; message.textContent = note; $('[name=password]', form).value = ''; return; }
    history.back();
  }
};

// Tap and hold a row for about half a second to start selecting.
let press = null, swallow = false;
const cancelPress = () => { if (press) clearTimeout(press.t); press = null; };
document.addEventListener('pointerdown', e => {
  swallow = false; cancelPress();
  const row = e.target.closest('.srow');
  if (!row || view.sel || e.button > 0) return;
  press = { x: e.clientX, y: e.clientY, t: setTimeout(() => {
    press = null; swallow = true;                 // the tap that follows the hold must not open the row
    if (navigator.vibrate) navigator.vibrate(30);
    startSelect(row);
  }, 450) };
});
document.addEventListener('pointermove', e => {
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) cancelPress();
});
document.addEventListener('pointerup', cancelPress);
document.addEventListener('pointercancel', cancelPress);
document.addEventListener('contextmenu', e => { if (e.target.closest('.srow')) e.preventDefault(); });
document.addEventListener('keydown', e => { if (e.key === 'Escape' && view.sel) endSelect(); });
document.addEventListener('dragstart', e => e.preventDefault());
// Drag a card by its handle to swap the table and the chart. While dragging, the other card slides out of the way.
let dragging = null;
document.addEventListener('pointerdown', e => {
  const handle = e.target.closest('.grip');
  if (!handle || e.button > 0 || dragging) return;
  const card = handle.closest('[data-card]'), other = $$('[data-card]').find(c => c !== card);
  if (!card || !other) return;
  e.preventDefault();
  const a = card.getBoundingClientRect(), o = other.getBoundingClientRect(), below = o.top > a.top;
  dragging = { id: e.pointerId, handle, card, other, y: e.clientY, a, o, below, crossed: false, gap: below ? o.top - a.bottom : a.top - o.bottom };
  try { handle.setPointerCapture(e.pointerId); } catch { }
  card.classList.add('dragging');
});
document.addEventListener('pointermove', e => {
  if (!dragging || e.pointerId !== dragging.id) return;
  const d = dragging, dy = e.clientY - d.y, center = d.a.top + d.a.height / 2 + dy, otherCenter = d.o.top + d.o.height / 2;
  d.card.style.transform = `translateY(${dy}px)`;
  d.crossed = d.below ? center > otherCenter : center < otherCenter;
  d.other.style.transform = d.crossed ? `translateY(${(d.below ? -1 : 1) * (d.a.height + d.gap)}px)` : '';
});
function endDrag(e, cancelled) {
  if (!dragging || e.pointerId !== dragging.id) return;
  const d = dragging;
  dragging = null;
  d.card.classList.remove('dragging');
  d.card.style.transform = ''; d.other.style.transform = '';
  if (!cancelled && d.crossed && moveSummaryCard(d.card.dataset.card, d.below ? 1 : -1)) draw();
  refreshSoon();   // anything that changed on another phone during the drag
}
document.addEventListener('pointerup', e => endDrag(e, false));
document.addEventListener('pointercancel', e => endDrag(e, true));
// The same with the keyboard: arrow up or down while the handle is focused.
document.addEventListener('keydown', e => {
  const handle = e.target.closest && e.target.closest('.grip');
  if (!handle || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
  e.preventDefault();
  if (moveSummaryCard(handle.dataset.grip, e.key === 'ArrowUp' ? -1 : 1)) { draw(); const again = $(`[data-grip=${handle.dataset.grip}]`); if (again) again.focus(); }
});


document.addEventListener('click', e => {
  if (swallow) { swallow = false; return; }
  if (view.sel) { const row = e.target.closest('.srow'); if (row) return toggleRow(row); }
  if (e.target.matches('[data-backdrop]')) return dismissLayers();
  const el = e.target.closest('[data-act]');
  if ((view.open || []).length && !e.target.closest('.drop')) { view.open = []; $$('.drop').forEach(d => d.classList.remove('open')); }
  if (el && actions[el.dataset.act]) actions[el.dataset.act](el);
});

document.addEventListener('submit', e => {
  e.preventDefault();
  const form = e.target;
  if (form.dataset.form !== 'login' && !form.reportValidity()) return;
  submits[form.dataset.form](form, Object.fromEntries(new FormData(form)));
});

document.addEventListener('input', e => {
  const t = e.target;
  if (t.matches('[data-search]')) {
    view.q = t.value; view.page = 1; draw();
    const box = $('[data-search]'); box.focus();
  } else if (t.name === 'qty') updateNewStock();
});

document.addEventListener('change', e => {
  const t = e.target;
  if (t.dataset.filter) {
    const key = t.dataset.filter;
    const set = new Set(view[key] || []);
    if (!t.value) set.clear(); else if (t.checked) set.add(t.value); else set.delete(t.value);
    view[key] = [...set]; view.page = 1; view.swap = '.rows'; draw();
  } else if (t.name === 'noExpiry') syncExpiry();
  else if (t.matches('[data-alerts]')) {
    t.disabled = true;
    DB.setAlerts(t.dataset.alerts, t.checked)
      .catch(error => { console.error(error); t.checked = !t.checked; const m = $('.error', t.closest('.dialog')); if (m) m.textContent = dbMessage(error); })
      .finally(() => { t.disabled = false; });
  }
  else if (t.matches('[data-staff-editing]')) {
    t.disabled = true;
    DB.setStaffEditing(t.checked).then(() => showUndo(null, t.checked ? 'Staff can edit items' : 'Staff can only adjust stock'))
      .catch(error => { console.error(error); t.checked = !t.checked; $('#staff-edit-error').textContent = dbMessage(error); })
      .finally(() => { t.disabled = false; });
  }
});

/* ---------- router ---------- */
const routes = {
  login: loginScreen, loading: loadingScreen, summary: summaryScreen, items: itemsScreen, item: itemScreen,
  categories: categoriesScreen, audit: auditScreen, employees: employeesScreen, account: accountScreen
};
const OWNER_ONLY = ['employees'];   // staff see the audit trail too, with only their own changes

// Redraw the current screen and keep the scroll position.
function draw() {
  const [, name, arg] = location.hash.split('/');
  const top = $('.content') ? $('.content').scrollTop : 0;
  // Keep the search input in place while typing so the phone keyboard stays open.
  const typing = document.activeElement && document.activeElement.matches('[data-search]');
  const oldSearch = typing ? document.activeElement.closest('.search') : null;
  routes[name](arg);
  if (oldSearch && $('.search')) { $('.search').replaceWith(oldSearch); oldSearch.querySelector('input').focus(); }
  if ($('.content')) $('.content').scrollTop = top;
  // Content that changed inside the screen (tab, page, filter) fades in.
  applySel();
  if (view.swap) { $$(view.swap, screen).forEach(n => n.classList.add('swap')); view.swap = null; }
}

// Copy what is on screen (the screen and any open drawer or dialog) so it can dissolve away.
function snapshot() {
  if (!screen.firstElementChild) return null;
  const ghost = document.createElement('div');
  ghost.id = 'ghost';
  const clone = screen.cloneNode(true);
  clone.removeAttribute('id');
  clone.className = 'screen-clone';
  ghost.append(clone, ...[...layers.children].map(c => c.cloneNode(true)));
  return { ghost, top: $('.content') ? $('.content').scrollTop : 0 };
}
function dissolve(snap) {
  const old = $('#ghost');
  if (old) old.remove();
  phone.append(snap.ghost);
  const content = $('.content', snap.ghost);
  if (content) content.scrollTop = snap.top;
  setTimeout(() => snap.ghost.remove(), 350);
}

function render() {
  const name = location.hash.split('/')[1];
  const snap = snapshot();
  timers.forEach(clearTimeout); timers = [];
  closeLayers();
  endSelect(true);
  view = {};
  if (!routes[name]) return go('/login');
  if (name !== 'login' && !user) return go('/login');           // reload or direct link
  if (OWNER_ONLY.includes(name) && !isOwner()) return go('/summary');
  screen.innerHTML = '';
  draw();
  // Screen to screen change: the old screen dissolves into the new one, as in the Figma prototype.
  if (snap) dissolve(snap);
}

window.addEventListener('hashchange', render);

// Fetches the latest data and redraws the screen if something changed. It runs when the app is shown again (another tab,
// phone unlocked) and, through DB.live, a moment after another phone changes something. Changes this phone made itself
// come back the same, so they cause no redraw.
const DATA_SCREENS = ['summary', 'items', 'item', 'categories', 'audit', 'employees'];
const dataSignature = () => JSON.stringify([DB.items, DB.categories, DB.employees, DB.chart, user && user.staffCanEdit,
  DB.audit.map(a => a.id + ':' + (a.undoneBy || ''))]);
let refreshing = false, refreshAgain = false, refreshTimer = null;
async function refresh() {
  if (!user || user.guest) return;
  if (refreshing) { refreshAgain = true; return; }
  refreshing = true;
  try {
    const before = dataSignature();
    try { await DB.load(); } catch (error) {
      console.error(error);
      // The owner deactivated or removed this person while the app was open.
      if (error.code === 'inactive') { DB.live.stop(); try { await sb.auth.signOut(); } catch { } alert(error.message); go('/login'); }
      return;
    }
    if (!user || dataSignature() === before) return;
    // Redraw unless a form, drawer or selection is open, so nothing being typed is lost. The data is already up to date.
    if (DATA_SCREENS.includes(location.hash.split('/')[1]) && !layers.innerHTML && !view.sel && !dragging) draw();
  } finally {
    refreshing = false;
    if (refreshAgain) { refreshAgain = false; refresh(); }
  }
}
const refreshSoon = () => { clearTimeout(refreshTimer); refreshTimer = setTimeout(refresh, 400); };   // one change can send several events
document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });

render();
