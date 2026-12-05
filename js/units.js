/* Unit picker for the item form (loaded after app.js).
   - The unit is suggested from the category (Dairy -> L, Coffee -> kg, ...).
   - Common units show as tappable chips under the field; units already used by other items are added as chips too.
   - Typed units are matched to an existing unit ignoring case ("KG" -> "kg"), so the list stays consistent.
   - Staff pick from the chips only (no free typing); owner access can also type a custom unit.
   - Changing the unit of an item that already has stock asks for confirmation, because the stock is not converted.
   It replaces itemForm() and wraps submits.item from app.js, so app.js itself is unchanged. */
(() => {
  const BASE_UNITS = ['L', 'mL', 'kg', 'g', 'pcs', 'btl', 'pack', 'box', 'can'];
  const UNIT_BY_CATEGORY = { Dairy: 'L', Coffee: 'kg', Syrups: 'btl', Powders: 'kg', Pastries: 'pcs' };

  // Base units first, then any unit already used by an item (case-insensitive, no duplicates).
  const knownUnits = () => {
    const list = [...BASE_UNITS];
    DB.items.forEach(i => {
      const u = String(i.unit || '').trim();
      if (u && !list.some(x => x.toLowerCase() === u.toLowerCase())) list.push(u);
    });
    return list;
  };
  const canonicalUnit = raw => {
    const u = String(raw || '').trim().replace(/\s+/g, ' ');
    return knownUnits().find(x => x.toLowerCase() === u.toLowerCase()) || u.toLowerCase();
  };

  const chipsHtml = () => knownUnits()
    .map(u => `<button type="button" class="chip" data-act="unit-pick" data-unit="${esc(u)}" aria-pressed="false">${esc(u)}</button>`).join('');

  function syncChips(form) {
    const now = canonicalUnit($('[name=unit]', form).value);
    $$('.chip', form).forEach(c => {
      const on = c.dataset.unit === now;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', on);
    });
  }

  itemForm = function (id, barcode) {
    // Every item needs a category, so a new business adds one first.
    if (!DB.categories.length) {
      dialog(`<p>Add a category first, for example Dairy or Coffee. Every item belongs to one.</p>
        <div class="actions"><button class="text-btn" data-act="nav" data-path="/categories">Go to Categories</button><button type="button" class="text-btn gray" data-act="close">Cancel</button></div>`);
      return;
    }
    const i = id ? DB.item(id) : null;
    const val = (key, sample) => i ? `value="${esc(i[key])}"` : `placeholder="${sample}"`;
    const typed = isOwner();   // staff choose from the chips only
    const startUnit = i ? i.unit : (UNIT_BY_CATEGORY[DB.categories[0]] || '');
    dialog(`<form data-form="item" data-id="${i ? i.id : ''}">
      ${field('Name', 'name', val('name', 'Fresh Milk'), true)}
      <label class="field"><span>Category <em>*</em></span><select name="category" required>${DB.categories.map(c => `<option ${i && i.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      ${field('Current Stock', 'stock', 'type="number" min="0" step="any" ' + val('stock', '3'), true)}
      <div class="field unit-field">
        <span>Unit <em>*</em></span>
        <input name="unit" value="${esc(startUnit)}" maxlength="12" autocomplete="off" ${typed ? '' : 'readonly'} required>
        <div class="chips" role="group" aria-label="Units">${chipsHtml()}</div>
        <p class="hint">${typed ? 'Pick a unit or type your own.' : 'Pick a unit.'}</p>
      </div>
      ${field('Reorder Level', 'reorder', 'type="number" min="0" step="any" ' + val('reorder', '10'))}
      ${field('Expiry Date', 'expiry', `type="date" value="${i ? esc(i.expiry) : ''}"`)}
      <label class="check field"><input type="checkbox" name="noExpiry" ${i && !i.expiry ? 'checked' : ''}>No expiry date</label>
      ${field('Barcode', 'barcode', 'inputmode="numeric" ' + (barcode ? `value="${esc(barcode)}"` : val('barcode', '4800010000011')))}
      <p class="error" role="alert"></p>
      ${saveCancel()}
    </form>`);
    syncExpiry();
    syncChips($('[data-form=item]', layers));
  };

  actions['unit-pick'] = el => {
    const form = el.closest('form');
    const input = $('[name=unit]', form);
    input.value = el.dataset.unit;
    input.dataset.touched = '1';
    syncChips(form);
  };

  document.addEventListener('input', e => {
    const t = e.target;
    if (t.name === 'unit' && t.closest('[data-form=item]')) { t.dataset.touched = '1'; syncChips(t.form); }
  });
  // A new item follows its category's usual unit until a unit has been picked or typed.
  document.addEventListener('change', e => {
    const t = e.target;
    if (t.name !== 'category' || !t.closest('[data-form=item]')) return;
    const form = t.form, input = $('[name=unit]', form);
    if (form.dataset.id || input.dataset.touched) return;
    input.value = UNIT_BY_CATEGORY[t.value] || '';
    syncChips(form);
  });

  const saveItem = submits.item;
  submits.item = (form, data) => {
    data.unit = canonicalUnit(data.unit);
    if (!data.unit) { $('.error', form).textContent = 'Pick a unit.'; return; }
    const old = form.dataset.id && DB.item(form.dataset.id);
    if (old && old.unit !== data.unit && old.stock > 0 &&
        !confirm(`Change the unit from ${old.unit} to ${data.unit}? The current stock of ${old.stock} is not converted.`)) return;
    saveItem(form, data);
  };
})();
