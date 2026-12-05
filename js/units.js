/* Units in the item form (loaded after app.js).
   - The unit is suggested from the category (Dairy -> L, Coffee -> kg, ...).
   - Common units show as tappable chips under the field; units already used by other items are added as chips too.
   - Typed units are matched to an existing unit ignoring case ("KG" -> "kg"), so the list stays consistent.
   - Staff pick from the chips only (no free typing); owner access can also type a custom unit.
   - Changing to a unit that converts (kg <-> g, L <-> mL) converts the stock, reorder level and pack sizes in the form.
     Changing to one that does not (kg -> pcs) asks for confirmation when the item has stock, because nothing is converted.
   - Pack sizes: the owner can add sizes such as "1 box = 12 pcs". Stock can then be adjusted in boxes (see app.js).
   It replaces itemForm() and wraps submits.item from app.js. Unit conversion helpers (unitFactor, unitChoices) are in app.js. */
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
    $$('.unit-field .chip', form).forEach(c => {
      const on = c.dataset.unit === now;
      c.classList.toggle('on', on);
      c.setAttribute('aria-pressed', on);
    });
    $$('.pack-base', form).forEach(el => { el.textContent = now; });
  }

  /* ---------- pack sizes ---------- */
  const packRow = (p = {}, edit = true) => `<div class="pack-row">
    <span>1</span>
    <input name="pack-unit" value="${esc(p.unit || '')}" placeholder="box" maxlength="12" autocomplete="off" aria-label="Pack name" ${edit ? '' : 'readonly'}>
    <span>=</span>
    <input name="pack-size" type="number" min="0" step="any" value="${p.size ?? ''}" placeholder="12" aria-label="How many in one pack" ${edit ? '' : 'readonly'}>
    <span class="pack-base"></span>
    ${edit ? `<button type="button" class="pack-remove" data-act="pack-remove" aria-label="Remove pack size">${ICONS.close}</button>` : ''}
  </div>`;

  const readPacks = form => $$('.pack-row', form).map(row => ({
    unit: $('[name=pack-unit]', row).value.trim(),
    size: $('[name=pack-size]', row).value.trim()
  })).filter(p => p.unit || p.size);

  /* ---------- converting the numbers in the form when the unit changes ---------- */
  // form.dataset.unit is the unit the numbers in the form are in.
  function unitChanged(form) {
    const input = $('[name=unit]', form);
    const next = canonicalUnit(input.value);
    const now = form.dataset.unit;
    const hint = $('.unit-field .hint', form);
    syncChips(form);
    if (!next || next === now) { hint.textContent = hint.dataset.base; return; }
    const f = unitFactor(now, next);
    const fields = [$('[name=stock]', form), $('[name=reorder]', form), ...$$('[name=pack-size]', form)];
    const filled = fields.filter(el => el.value.trim() !== '');
    if (f !== null) {
      filled.forEach(el => { el.value = round(Number(el.value) * f); });
      form.dataset.unit = next;
      hint.textContent = filled.length ? `Converted from ${now}: amounts are now in ${next}.` : hint.dataset.base;
    } else {
      if (!filled.length) form.dataset.unit = next;   // nothing to convert
      hint.textContent = filled.length ? `${now} and ${next} do not convert, so the amounts were not changed.` : hint.dataset.base;
    }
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
    const typed = isOwner();   // staff choose from the chips only, and cannot change pack sizes
    const startUnit = i ? i.unit : (UNIT_BY_CATEGORY[DB.categories[0]] || '');
    const baseHint = typed ? 'Pick a unit or type your own.' : 'Pick a unit.';
    const packs = i ? i.packs : [];
    dialog(`<form data-form="item" data-id="${i ? i.id : ''}" data-unit="${esc(startUnit)}" data-orig-unit="${i ? esc(i.unit) : ''}">
      ${field('Name', 'name', val('name', 'Fresh Milk'), true)}
      <label class="field"><span>Category <em>*</em></span><select name="category" required>${DB.categories.map(c => `<option ${i && i.category === c ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      ${field('Current Stock', 'stock', 'type="number" min="0" step="any" ' + val('stock', '3'), true)}
      <div class="field unit-field">
        <span>Unit <em>*</em></span>
        <input name="unit" value="${esc(startUnit)}" maxlength="12" autocomplete="off" ${typed ? '' : 'readonly'} required>
        <div class="chips" role="group" aria-label="Units">${chipsHtml()}</div>
        <p class="hint" data-base="${baseHint}">${baseHint}</p>
      </div>
      ${field('Reorder Level', 'reorder', 'type="number" min="0" step="any" ' + val('reorder', '10'))}
      ${field('Expiry Date', 'expiry', `type="date" value="${i ? esc(i.expiry) : ''}"`)}
      <label class="check field"><input type="checkbox" name="noExpiry" ${i && !i.expiry ? 'checked' : ''}>No expiry date</label>
      ${field('Barcode', 'barcode', 'inputmode="numeric" ' + (barcode ? `value="${esc(barcode)}"` : val('barcode', '4800010000011')))}
      ${typed || packs.length ? `<div class="field packs">
        <span>Pack Sizes</span>
        <div class="pack-list">${packs.map(p => packRow(p, typed)).join('')}</div>
        ${typed ? '<button type="button" class="text-btn" data-act="pack-add">Add pack size</button>' : ''}
        <p class="hint">${typed ? 'For example 1 box = 12 pcs. Stock can then be added or removed in boxes.' : 'Only the owner can change pack sizes.'}</p>
      </div>` : ''}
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
    unitChanged(form);
  };
  actions['pack-add'] = el => {
    const form = el.closest('form');
    $('.pack-list', form).insertAdjacentHTML('beforeend', packRow());
    syncChips(form);
    const rows = $$('.pack-row', form);
    $('[name=pack-unit]', rows[rows.length - 1]).focus();
  };
  actions['pack-remove'] = el => el.closest('.pack-row').remove();

  document.addEventListener('input', e => {
    const t = e.target;
    if (t.name === 'unit' && t.closest('[data-form=item]')) { t.dataset.touched = '1'; syncChips(t.form); }
  });
  document.addEventListener('change', e => {
    const t = e.target;
    if (!t.closest || !t.closest('[data-form=item]')) return;
    const form = t.form;
    // A typed unit is converted to once the field is left.
    if (t.name === 'unit') return unitChanged(form);
    // A new item follows its category's usual unit until a unit has been picked or typed.
    if (t.name !== 'category') return;
    const input = $('[name=unit]', form);
    if (form.dataset.id || input.dataset.touched) return;
    input.value = UNIT_BY_CATEGORY[t.value] || '';
    unitChanged(form);
  });

  const saveItem = submits.item;
  submits.item = (form, data) => {
    const message = $('.error', form);
    data.unit = canonicalUnit(data.unit);
    if (!data.unit) { message.textContent = 'Pick a unit.'; return; }
    if (canonicalUnit($('[name=unit]', form).value) !== form.dataset.unit) unitChanged(form);   // typed and saved without leaving the field

    // Pack sizes: each needs a name and a size, names differ from the unit and from each other.
    const packs = readPacks(form);
    const seen = new Set();
    for (const p of packs) {
      if (!p.unit) { message.textContent = 'Give every pack size a name, for example box.'; return; }
      if (!(Number(p.size) > 0)) { message.textContent = `Enter how many ${data.unit} are in one ${p.unit}.`; return; }
      if (p.unit.toLowerCase() === data.unit.toLowerCase()) { message.textContent = 'A pack size cannot have the same name as the unit.'; return; }
      if (seen.has(p.unit.toLowerCase())) { message.textContent = `Pack size ${p.unit} is listed twice.`; return; }
      seen.add(p.unit.toLowerCase());
    }
    data.packs = packs.map(p => ({ unit: p.unit, size: Number(p.size) }));
    // Read the numbers again: they may have just been converted.
    data.stock = $('[name=stock]', form).value;
    data.reorder = $('[name=reorder]', form).value;

    const old = form.dataset.id && DB.item(form.dataset.id);
    const orig = form.dataset.origUnit;
    // The numbers are in the new unit only when every unit change on the way converted them.
    const converted = form.dataset.unit === data.unit;
    data.unitFactor = old && orig !== data.unit && converted ? unitFactor(orig, data.unit) : null;
    if (old && orig !== data.unit && !data.unitFactor && old.stock > 0 &&
        !confirm(`Change the unit from ${orig} to ${data.unit}? ${orig} and ${data.unit} do not convert, so the current stock of ${data.stock} is kept as it is.`)) return;
    return saveItem(form, data);
  };
})();
