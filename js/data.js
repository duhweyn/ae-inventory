/* Your business's data, kept in Supabase (loaded after supabase.js, before app.js).
   DB holds a copy of the signed-in business's categories, items, audit trail and employees, so the screens can read it
   straight away. DB.load() fills it at sign-in, and every change is saved to Supabase first, then the copy is reloaded.
   The database's access rules decide what each person can see and change: staff see only their own audit entries and no employee list. */

// Today's date in this device's time zone, as YYYY-MM-DD.
const localIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => localIso(new Date());
const TIME_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila'; } catch { return 'Asia/Manila'; } })();

const AUDIT_COLS = 'id, item_ref, item_name, kind, reason, note, from_qty, to_qty, unit, changes, undo_of, undone_by, changed_by, changed_by_name, created_at, profiles(full_name)';

const DB = {
  categories: [],   // names, A to Z
  categoryIds: {},  // name -> id
  items: [],        // { id, name, category, categoryId, stock, unit, reorder, expiry, barcode, packs: [{ unit, size }], updated }
  audit: [],        // { id, itemId, item, kind, reason, note, who, whoId, date, time, from, to, unit, changes, undoOf, undoneBy }, newest first
                    // the owner gets everyone's entries; staff get only their own
  employees: [],    // { id, name, username, role, active, owner, me } (owner only)
  chart: [],        // { day, changes } for the 7 days of the week on show, oldest first
  week: 0,          // 0 = the last 7 days ending today, 1 = the 7 days before that, and so on

  reset() {
    this.live.stop();
    this.categories = []; this.categoryIds = {}; this.items = []; this.audit = []; this.employees = []; this.chart = []; this.week = 0;
  },

  // Live updates: Supabase Realtime tells this phone when another phone changes the business's data, and onChange
  // (app.js refresh) fetches it. Realtime applies the same access rules as normal reads, so staff are told only about
  // rows they may see. If the connection drops, the app still refreshes whenever it is shown again.
  live: {
    channel: null, connected: false,
    start(onChange) {
      this.stop();
      if (!sb || typeof sb.channel !== 'function') return;
      try {
        const channel = sb.channel('business-data');
        ['items', 'categories', 'stock_changes', 'profiles', 'businesses'].forEach(table =>
          channel.on('postgres_changes', { event: '*', schema: 'public', table }, onChange));
        channel.subscribe(status => {
          // Changes made while the connection was down are fetched as soon as it comes back.
          if (status === 'SUBSCRIBED') { if (this.connected) onChange(); this.connected = true; }
        });
        this.channel = channel;
      } catch (error) { console.error(error); }
    },
    stop() {
      if (this.channel) { try { sb.removeChannel(this.channel); } catch (error) { console.error(error); } }
      this.channel = null; this.connected = false;
    }
  },

  // The last day of the week on show, as YYYY-MM-DD (today for week 0).
  weekEnd() { const d = new Date(); d.setDate(d.getDate() - 7 * this.week); return localIso(d); },

  // Reads everything for the signed-in business. Throws when Supabase answers with an error.
  async load() {
    const check = ({ data, error }) => { if (error) throw error; return data || []; };
    const [business, cats, items, audit, people, chart] = await Promise.all([
      sb.from('businesses').select('name, staff_can_edit').maybeSingle().then(r => { if (r.error) throw r.error; return r.data; }),
      sb.from('categories').select('id, name').order('name').then(check),
      sb.from('items').select('id, name, unit, stock, reorder_level, expiry, barcode, pack_sizes, updated_at, category_id').order('name').then(check),
      sb.from('stock_changes').select(AUDIT_COLS)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000).then(check),
      sb.from('profiles').select('id, full_name, username, role, active, email_alerts').order('full_name').then(check),
      sb.rpc('stock_change_counts', { p_days: 7, p_time_zone: TIME_ZONE, p_end: this.weekEnd() }).then(check)
    ]).catch(error => {
      // Once the owner deactivates or removes someone, the database no longer finds their business.
      if (/not signed in to a business/i.test(error.message || '')) throw Object.assign(new Error('This account has been deactivated. Ask the owner of the business.'), { code: 'inactive' });
      throw error;
    });
    // A deactivated or removed person can no longer read their business.
    if (!business) throw Object.assign(new Error('This account has been deactivated. Ask the owner of the business.'), { code: 'inactive' });
    user.business = business.name;
    user.staffCanEdit = business.staff_can_edit !== false;   // the owner may have changed it since sign-in
    const catName = {};
    cats.forEach(c => { catName[c.id] = c.name; });
    this.categories = cats.map(c => c.name);
    this.categoryIds = Object.fromEntries(cats.map(c => [c.name, c.id]));
    this.items = items.map(i => ({
      id: i.id, name: i.name, category: catName[i.category_id] || '', categoryId: i.category_id,
      stock: Number(i.stock), unit: i.unit, reorder: Number(i.reorder_level),
      expiry: i.expiry || '', barcode: i.barcode || '', updated: localIso(new Date(i.updated_at)),
      packs: (i.pack_sizes || []).map(p => ({ unit: p.unit, size: Number(p.size) }))
    }));
    const nameNow = Object.fromEntries(this.items.map(i => [i.id, i.name]));
    this.audit = audit.map(a => this.auditRow(a, nameNow));
    // Staff can read only their own profile, so the list stays empty for them (the Employees screen is owner-only).
    this.employees = isOwner() ? people.map(p => ({
      id: p.id, name: p.full_name, username: p.username, active: p.active,
      owner: p.role === 'owner', me: p.id === user.id, alerts: !!p.email_alerts,
      role: (p.role === 'owner' ? 'Owner' : 'Staff') + (p.active ? '' : ' - Inactive')
    })) : [];
    this.chart = chart.map(c => ({ day: c.day, changes: c.changes }));
  },

  // Shows another week on the Stock Summary chart (the week arrows). The week changes only if the data arrived.
  async setWeek(week) {
    const end = new Date(); end.setDate(end.getDate() - 7 * week);
    const { data, error } = await sb.rpc('stock_change_counts', { p_days: 7, p_time_zone: TIME_ZONE, p_end: localIso(end) });
    if (error) throw error;
    this.week = week;
    this.chart = (data || []).map(c => ({ day: c.day, changes: c.changes }));
  },

  item(id) { return this.items.find(i => i.id === Number(id)); },

  // One stock_changes row from the database, as the screens use it.
  auditRow(a, nameNow = {}) {
    const at = new Date(a.created_at);
    return {
      id: a.id, itemId: a.item_ref, item: nameNow[a.item_ref] || a.item_name, kind: a.kind, reason: a.reason, note: a.note || '',
      who: ((a.profiles && a.profiles.full_name) || a.changed_by_name || 'Former employee').split(/\s+/)[0], whoId: a.changed_by,
      date: localIso(at), time: at.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
      from: Number(a.from_qty), to: Number(a.to_qty), unit: a.unit, changes: a.changes || {},
      undoOf: a.undo_of, undoneBy: a.undone_by
    };
  },

  // The whole audit trail (the screens only keep the newest 1000), read a page at a time. For "Download my data".
  async fullAudit() {
    const nameNow = Object.fromEntries(this.items.map(i => [i.id, i.name])), rows = [];
    for (let from = 0; ; from += 1000) {
      const { data, error } = await sb.from('stock_changes').select(AUDIT_COLS)
        .order('created_at', { ascending: false }).order('id', { ascending: false }).range(from, from + 999);
      if (error) throw error;
      rows.push(...data);
      if (data.length < 1000) break;
    }
    return rows.map(a => this.auditRow(a, nameNow));
  },

  // An update or delete that the access rules block changes nothing and returns no error, so the rows are counted.
  async changed(query) {
    const { data, error } = await query.select('id');
    if (error) throw error;
    if (!data || !data.length) throw Object.assign(new Error('Not saved: you do not have permission, or it was already removed.'), { code: 'none' });
    return data;
  },

  // The database logs every change to an item in the audit trail. Each of these returns the ids of the
  // entries it wrote, which is what DB.undo() needs to reverse the change.
  async call(name, args) {
    const { data, error } = await sb.rpc(name, args);
    if (error) throw error;
    await this.load();
    return data || [];
  },

  // Adds or edits an item. unitFactor is set when the unit changed and the numbers were converted (kg -> g = 1000).
  saveItem(id, values, unitFactor = null) {
    const categoryId = this.categoryIds[values.category];
    if (!categoryId) return Promise.reject(new Error('Pick a category.'));
    return this.call('save_item', {
      p_id: id ? Number(id) : null, p_name: values.name, p_category_id: categoryId, p_unit: values.unit,
      p_stock: values.stock, p_reorder: values.reorder, p_expiry: values.expiry || null, p_barcode: values.barcode || null,
      p_pack_sizes: values.packs || [], p_unit_factor: unitFactor
    });
  },

  // Sets the stock (scanner or adjust panel).
  adjust(id, newStock, reason, note) {
    return this.call('adjust_stock', { p_item_id: Number(id), p_new_stock: newStock, p_reason: reason, p_note: note || null });
  },

  removeItems(ids) {
    return this.call('delete_items', { p_ids: ids.map(Number) });
  },

  // Reverses audit entries (newest first). The undo is itself recorded in the audit trail.
  undo(ids) {
    return this.call('undo_changes', { p_ids: ids.map(Number) });
  },

  async removeAudit(ids) {
    await this.changed(sb.from('stock_changes').delete().in('id', ids.map(Number)));
    await this.load();
  },

  async addCategory(name) {
    const { error } = await sb.from('categories').insert({ business_id: user.businessId, name });
    if (error) throw error;
    await this.load();
  },

  async removeCategories(names) {
    const ids = names.map(n => this.categoryIds[n]).filter(Boolean);
    await this.changed(sb.from('categories').delete().in('id', ids));
    await this.load();
  },

  // Staff logins are made and changed by the manage-staff server function (owner only).
  async fn(name, body) {
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      let message = error.message;
      try { const answer = await error.context.json(); if (answer && answer.error) message = answer.error; } catch { }
      throw Object.assign(new Error(message), { code: 'staff' });
    }
    return data;
  },
  async staff(action, body = {}, reload = true) {
    const data = await this.fn('manage-staff', { action, ...body });
    if (reload) await this.load();
    return data;
  },

  // Deletes the signed-in person's own account. The last owner deleting theirs deletes the whole business.
  deleteAccount() { return this.fn('manage-staff', { action: 'delete_account', confirm: 'DELETE' }); },

  // Who gets the daily stock email, and a test send to the signed-in owner.
  async setAlerts(id, on) {
    await this.changed(sb.from('profiles').update({ email_alerts: on }).eq('id', id));
    await this.load();
  },
  testAlert() { return this.fn('send-alerts', { action: 'test' }); },

  async setStaffEditing(on) {
    await this.changed(sb.from('businesses').update({ staff_can_edit: on }).eq('id', user.businessId));
    user.staffCanEdit = on;
  },

  async renameBusiness(name) {
    await this.changed(sb.from('businesses').update({ name }).eq('id', user.businessId));
    user.business = name;
  }
};

// Supabase error -> a sentence for the screen.
function dbMessage(error) {
  const text = (error && error.message) || String(error);
  if (error && error.code === '23505') {
    if (/^Another item/.test(text)) return text;
    if (/barcode/.test(text)) return 'Another item already uses this barcode.';
    if (/categories/.test(text)) return 'A category with this name already exists.';
    return 'This already exists.';
  }
  if (error && error.code === '23503') return 'This is still in use, so it cannot be deleted.';
  if (error && error.code === '42501') return /row-level security|permission denied/i.test(text) ? 'You do not have permission to do this.' : text;
  if (/failed to fetch|failed to send|network|load failed/i.test(text)) return 'Could not reach the server. Check your internet connection and try again.';
  return text;
}
