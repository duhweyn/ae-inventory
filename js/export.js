/* Download my data (loaded after app.js): items, audit trail and employees as CSV files that open in Excel or Sheets,
   or everything as one JSON file. Staff get what they can see: the items and their own changes. */
(() => {
  const stamp = () => todayIso();
  const fileName = (what, ext) => `${(user.business || 'inventory').replace(/[^\p{L}\p{N} ._-]+/gu, '').trim().replace(/\s+/g, '-') || 'inventory'}-${what}-${stamp()}.${ext}`;

  // Text that starts with = + - @ would run as a formula in Excel, so it gets a leading apostrophe.
  const cell = v => {
    if (v === null || v === undefined) return '';
    let t = String(v);
    if (typeof v === 'string' && /^[=+\-@\t\r]/.test(t)) t = "'" + t;
    return /[",\r\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t;
  };
  const csv = (header, rows) => '﻿' + [header, ...rows].map(r => r.map(cell).join(',')).join('\r\n') + '\r\n';

  function save(name, text, type) {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const a = document.createElement('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  const status = i => statusNames(i).join(' / ');
  const itemsCsv = () => csv(
    ['Name', 'Category', 'Stock', 'Unit', 'Reorder level', 'Expiry', 'Barcode', 'Pack sizes', 'Status', 'Last updated'],
    DB.items.map(i => [i.name, i.category, i.stock, i.unit, i.reorder, i.expiry, i.barcode, packText(i), status(i), i.updated]));

  const auditState = a => a.undoOf ? 'Undo of an earlier change' : a.undoneBy ? 'Undone' : '';
  const auditCsv = rows => csv(
    ['Date', 'Time', 'Item', 'Type', 'Reason', 'From', 'To', 'Unit', 'Note', 'By', 'Status'],
    rows.map(a => [a.date, a.time, a.item, a.kind, a.reason, a.from, a.to, a.unit, a.note, a.who, auditState(a)]));

  const employeesCsv = () => csv(['Name', 'Username', 'Role', 'Active', 'Daily email alerts'],
    DB.employees.map(e => [e.name, e.username, e.owner ? 'Owner' : 'Staff', e.active ? 'Yes' : 'No', e.alerts ? 'Yes' : 'No']));

  actions['export-dialog'] = () => {
    const owner = isOwner();
    dialog(`<div class="entry" data-export>
      <h3>Download my data</h3>
      <p class="note">Spreadsheet files (.csv) open in Excel, Numbers or Google Sheets.</p>
      <div class="rows">
        <button class="item slim" data-act="export" data-what="items">Items<small>${DB.items.length} item${DB.items.length === 1 ? '' : 's'}</small></button>
        <button class="item slim" data-act="export" data-what="audit">Audit trail<small>${owner ? 'Everyone\'s changes' : 'Your changes'}</small></button>
        ${owner ? `<button class="item slim" data-act="export" data-what="employees">Employees<small>${DB.employees.length} ${DB.employees.length === 1 ? 'person' : 'people'}</small></button>` : ''}
        <button class="item slim" data-act="export" data-what="all">Everything<small>One backup file (.json)</small></button>
      </div>
      <p class="error" role="alert"></p>
      <div class="actions"><button type="button" class="text-btn gray" data-act="close">Close</button></div>
    </div>`);
  };

  actions.export = async el => {
    const box = el.closest('.dialog'), message = $('.error', box), what = el.dataset.what;
    $$('button', box).forEach(b => { b.disabled = true; });
    message.textContent = '';
    try {
      if (what === 'items') save(fileName('items', 'csv'), itemsCsv(), 'text/csv;charset=utf-8');
      else if (what === 'employees') save(fileName('employees', 'csv'), employeesCsv(), 'text/csv;charset=utf-8');
      else {
        const audit = await DB.fullAudit();
        if (what === 'audit') save(fileName('audit-trail', 'csv'), auditCsv(audit), 'text/csv;charset=utf-8');
        else save(fileName('backup', 'json'), JSON.stringify({
          exportedAt: new Date().toISOString(), business: user.business,
          categories: DB.categories, items: DB.items, auditTrail: audit,
          employees: isOwner() ? DB.employees.map(e => ({ name: e.name, username: e.username, role: e.owner ? 'owner' : 'staff', active: e.active, emailAlerts: e.alerts })) : undefined
        }, null, 2), 'application/json');
      }
    } catch (error) {
      console.error(error);
      $$('button', box).forEach(b => { b.disabled = false; });
      message.textContent = dbMessage(error);
      return;
    }
    dismissLayers();
    showUndo(null, 'Download started');
  };
})();
