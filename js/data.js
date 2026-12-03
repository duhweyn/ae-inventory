/* In-memory sample data matching the Figma screens. Reloading the page resets it.
   Every read and write goes through DB, so this is the file to replace with Supabase. */

// Fixed "today" so statuses match the Figma screens (week of 11-17 Oct 2026).
const TODAY = '2026-10-17';
// false = staff screens look exactly like the Figma "Staff" page.
// true  = hide add / edit / delete from staff, as the paper's scope describes.
const STAFF_READ_ONLY = false;

const DB = {
  categories: ['Dairy', 'Coffee', 'Syrups', 'Powders', 'Pastries'],
  // Fresh Milk comes from Figma. Reorder level, expiry and barcode of the others are made-up samples.
  items: [
    { id: 1, name: 'Fresh Milk', category: 'Dairy', stock: 3, unit: 'L', reorder: 5, expiry: '2026-10-20', barcode: '4800010000011', updated: '2026-10-15' },
    { id: 2, name: 'Espresso Beans', category: 'Coffee', stock: 3.5, unit: 'kg', reorder: 2, expiry: '2027-03-01', barcode: '4800010000028', updated: '2026-10-14' },
    { id: 3, name: 'Vanilla Syrup', category: 'Syrups', stock: 1, unit: 'btl', reorder: 2, expiry: '2027-01-15', barcode: '4800010000035', updated: '2026-10-15' },
    { id: 4, name: 'Matcha Powder', category: 'Powders', stock: 0, unit: 'kg', reorder: 1, expiry: '2027-02-10', barcode: '4800010000042', updated: '2026-10-13' },
    { id: 5, name: 'Muffins', category: 'Pastries', stock: 6, unit: 'pcs', reorder: 4, expiry: '2026-10-16', barcode: '4800010000059', updated: '2026-10-15' }
  ],
  audit: [
    { id: 1, item: 'Fresh Milk', reason: 'Restock', who: 'Nicole', date: '2026-10-15', from: 10, to: 12, unit: 'L' },
    { id: 2, item: 'Vanilla Syrup', reason: 'Reorder Level', who: 'Dwayne', date: '2026-10-15', from: 1, to: 2, unit: '' },
    { id: 3, item: 'Vanilla Syrup', reason: 'Waste', who: 'Anthony', date: '2026-10-15', from: 10, to: 8, unit: 'pcs' }
  ],
  employees: [
    { name: 'Dwayne Basterechia', username: 'dwaynedaboss', role: 'Owner' },
    { name: 'Nicole Mengote', username: 'little_ari', role: 'Staff' },
    { name: 'Anthony Quibral', username: 'tone_sakalam', role: 'Staff - Inactive' }
  ],
  // Demo logins. Replace with Supabase Auth. Any non-empty password is accepted.
  accounts: {
    'owner@demo.com': { role: 'owner', first: 'Dwayne', business: 'Store ni Boss D', email: 'owner@demo.com' },
    'staff@demo.com': { role: 'staff', first: 'Nicole', business: 'Store ni Boss D', email: 'staff@demo.com' }
  },
  chart: [0, 0, 0, 2, 2, 3, 1],

  item(id) { return this.items.find(i => i.id === Number(id)); },
  log(item, reason, from, to, who, unit = item.unit) {
    this.audit.unshift({ id: Math.max(0, ...this.audit.map(a => a.id)) + 1, item: item.name, reason, who, date: TODAY, from, to, unit });
  },
  saveItem(id, values, who) {
    const old = id && this.item(id);
    if (!old) {
      const item = { id: Math.max(0, ...this.items.map(i => i.id)) + 1, ...values, updated: TODAY };
      this.items.push(item);
      this.log(item, 'Added item', 0, item.stock, who);
      return;
    }
    const before = { ...old };
    Object.assign(old, values, { updated: TODAY });
    this.audit.forEach(a => { if (a.item === before.name) a.item = old.name; });
    if (before.stock !== old.stock) this.log(old, 'Edit', before.stock, old.stock, who);
    if (before.reorder !== old.reorder) this.log(old, 'Reorder Level', before.reorder, old.reorder, who, '');
  },
  adjust(id, newStock, reason, note, who) {
    const item = this.item(id);
    this.log(item, reason, item.stock, newStock, who);
    this.audit[0].note = note;
    item.stock = newStock;
    item.updated = TODAY;
  },
  removeItem(id, who) {
    const item = this.item(id);
    this.log(item, 'Deleted item', item.stock, 0, who);
    this.items = this.items.filter(i => i !== item);
  },
  removeAudit(ids) { this.audit = this.audit.filter(a => !ids.map(Number).includes(a.id)); },
  removeCategory(name) { this.categories = this.categories.filter(c => c !== name); },
  removeEmployee(username) { this.employees = this.employees.filter(e => e.username !== username); }
};
