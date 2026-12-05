# AE Coffee & Co. Inventory

A mobile-first inventory management app for AE Coffee & Co., built with plain HTML, CSS and JavaScript (no build step), with Supabase for sign-in and the database. It is a rebuild of the Figma screens.

| | |
|---|---|
| **Live app** | https://duhweyn.github.io/ae-inventory/ |
| **Figma design and prototype** | https://www.figma.com/design/fYAik4Q5YS2YMlGtYDwvoU/AE-INVENTORY-APP |

Open the live app on a phone for the intended experience. It also works in a desktop browser.

## About
AE Coffee & Co. is a small coffee business that tracks stock by estimate, with no recorded count. This app was made for an academic research project to show how a web-based inventory application could address that. It covers five features:

1. **Inventory masterlist:** items with units, barcodes, reorder levels, expiry dates and current stock.
2. **Barcode stock adjustment:** scan an item with the device camera to add, remove or set its stock.
3. **Low-stock and expiry alerts:** shown as a notification after login (emails are not sent yet).
4. **Audit trail:** who changed an item's stock, and when (owner only).
5. **User roles:** separate owner and staff access.

## Try it
Open the live app and tap **Create account** to set up a business as its owner. Confirm your email with the link Supabase sends, then log in. A new business starts empty: add a category, then items, then adjust stock by scanning a barcode or typing it.

## What works and what doesn't
- Sign-in, sign-up and password reset use Supabase Auth.
- Items, categories and stock adjustments are saved in Supabase. Each business sees only its own data, enforced by the database's access rules.
- Stock adjustments and stock edits are recorded in the audit trail. Added and deleted items and reorder-level changes are not recorded yet.
- Employees: the list shows real accounts, but adding and removing employees is not connected yet.
- No email is sent yet. The notification after login lists the items that need attention.
- Whether staff can add, edit and delete items is the business's `staff_can_edit` setting in the database (on by default).

## Files
- `index.html` page shell
- `js/supabase.js` connection to Supabase
- `js/auth.js` log in, create account, forgot password
- `js/data.js` loads and saves the business's data in Supabase
- `js/app.js` screens, navigation and interactions
- `js/units.js` unit picker in the item form
- `js/icons.js` icons from the Figma file
- `css/styles.css` styling and animations
- `assets/` logo image (`logo.png`)
