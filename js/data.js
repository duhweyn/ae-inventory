/* Your business's data, kept in Supabase (loaded after supabase.js, before app.js).
   DB holds a copy of the signed-in business's categories, items, audit trail and employees, so the screens can read it
   straight away. DB.load() fills it at sign-in, and every change is saved to Supabase first, then the copy is reloaded.
   The database's access rules decide what each person can see and change: staff get an empty audit trail and employee list. */

// Today's date in this device's time zone, as YYYY-MM-DD.
const localIso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const todayIso = () => localIso(new Date());
const TIME_ZONE = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Manila'; } catch { return 'Asia/Manila'; } })();

const DB = {
  categories: [],   // names, A to Z
  categoryIds: {},  // name -> id
  items: [],        // { id, name, category, categoryId, stock, unit, reorder, expiry, barcode, updated }
  audit: [],        // { id, itemId, item, reason, note, who, date, from, to, unit }, newest first
  employees: [],    // { id, name, username, role, active }
  chart: [],        // { day, changes } for the last 7 days, oldest first

  reset() {
    this.categories = []; this.categoryIds = {}; this.items = []; this.audit = []; this.employees = []; this.chart = [];
  },

  // Reads everything for the signed-in business. Throws when Supabase answers with an error.
  async load() {
    const check = ({ data, error }) => { if (error) throw error; return data || []; };
    const [cats, items, audit, people, chart] = await Promise.all([
      sb.from('categories').select('id, name').order('name').then(check),
      sb.from('items').select('id, name, unit, stock, reorder_level, expiry, barcode, updated_at, category_id').order('name').then(check),
      sb.from('stock_changes').select('id, item_id, item_name, reason, note, from_qty, to_qty, unit, created_at, profiles(full_name)')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1000).then(check),
      sb.from('profiles').select('id, full_name, username, role, active').order('full_name').then(check),
      sb.rpc('stock_change_counts', { p_days: 7, p_time_zone: TIME_ZONE }).then(check)
    ]);
    const catName = {};
    cats.forEach(c => { catName[c.id] = c.name; });
    this.categories = cats.map(c => c.name);
    this.categoryIds = Object.fromEntries(cats.map(c => [c.name, c.id]));
    this.items = items.map(i => ({
      id: i.id, name: i.name, category: catName[i.category_id] || '', categoryId: i.category_id,
      stock: Number(i.stock), unit: i.unit, reorder: Number(i.reorder_level),
      expiry: i.expiry || '', barcode: i.barcode || '', updated: localIso(new Date(i.updated_at))
    }));
    const nameNow = Object.fromEntries(this.items.map(i => [i.id, i.name]));
    this.audit = audit.map(a => ({
      id: a.id, itemId: a.item_id, item: nameNow[a.item_id] || a.item_name, reason: a.reason, note: a.note || '',
      who: a.profiles ? a.profiles.full_name.split(/\s+/)[0] : 'Former employee',
      date: localIso(new Date(a.created_at)), from: Number(a.from_qty), to: Number(a.to_qty), unit: a.unit
    }));
    // Staff can read only their own profile, so the list stays empty for them (the Employees screen is owner-only).
    this.employees = isOwner() ? people.map(p => ({
      id: p.id, name: p.full_name, username: p.username, active: p.active,
      role: p.role === 'owner' ? 'Owner' : p.active ? 'Staff' : 'Staff - Inactive'
    })) : [];
    this.chart = chart.map(c => ({ day: c.day, changes: c.changes }));
  },

  item(id) { return this.items.find(i => i.id === Number(id)); },

  // An update or delete that the access rules block changes nothing and returns no error, so the rows are counted.
  async changed(query) {
    const { data, error } = await query.select('id');
    if (error) throw error;
    if (!data || !data.length) throw Object.assign(new Error('Not saved: you do not have permission, or it was already removed.'), { code: 'none' });
    return data;
  },

  // Adds or edits an item. A stock change goes through adjust_stock, so it is logged in the audit trail.
  async saveItem(id, values) {
    const old = id && this.item(id);
    const categoryId = this.categoryIds[values.category];
    if (!categoryId) throw new Error('Pick a category.');
    const row = {
      name: values.name, category_id: categoryId, unit: values.unit, reorder_level: values.reorder,
      expiry: values.expiry || null, barcode: values.barcode || null, updated_at: new Date().toISOString()
    };
    if (old) {
      await this.changed(sb.from('items').update(row).eq('id', old.id));
      if (old.stock !== values.stock) await this.adjust(old.id, values.stock, 'Edit', '', false);
    } else {
      const { data, error } = await sb.from('items').insert({ ...row, business_id: user.businessId, stock: 0 }).select('id').single();
      if (error) throw error;
      if (values.stock > 0) await this.adjust(data.id, values.stock, 'Added item', '', false);
    }
    await this.load();
  },

  // Sets the stock and logs the change (who, when, from, to) in one step.
  async adjust(id, newStock, reason, note, reload = true) {
    const { error } = await sb.rpc('adjust_stock', { p_item_id: Number(id), p_new_stock: newStock, p_reason: reason, p_note: note || null });
    if (error) throw error;
    if (reload) await this.load();
  },

  async removeItems(ids) {
    await this.changed(sb.from('items').delete().in('id', ids.map(Number)));
    await this.load();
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

  async renameBusiness(name) {
    await this.changed(sb.from('businesses').update({ name }).eq('id', user.businessId));
    user.business = name;
  }
};

// Supabase error -> a sentence for the screen.
function dbMessage(error) {
  const text = (error && error.message) || String(error);
  if (error && error.code === '23505') {
    if (/barcode/.test(text)) return 'Another item already uses this barcode.';
    if (/categories/.test(text)) return 'A category with this name already exists.';
    return 'This already exists.';
  }
  if (error && error.code === '23503') return 'This is still in use, so it cannot be deleted.';
  if (error && error.code === '42501') return 'You do not have permission to do this.';
  if (/failed to fetch|network|load failed/i.test(text)) return 'Could not reach the server. Check your internet connection and try again.';
  return text;
}
