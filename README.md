# AE Coffee & Co. Inventory (front-end prototype)

A clickable, mobile-first inventory management prototype for AE Coffee & Co., built with plain HTML, CSS and JavaScript. It is a rebuild of the Figma screens, with no build step.

| | |
|---|---|
| **Live demo** | https://duhweyn.github.io/ae-inventory/ |
| **Figma design and prototype** | https://www.figma.com/design/fYAik4Q5YS2YMlGtYDwvoU/AE-INVENTORY-APP |

Open the live demo on a phone for the intended experience. It also works in a desktop browser.

## About
AE Coffee & Co. is a small coffee business that tracks stock by estimate, with no recorded count. This prototype was made for an academic research project to show how a web-based inventory application could address that. It covers five features:

1. **Inventory masterlist:** items with units, barcodes, reorder levels, expiry dates and current stock.
2. **Barcode stock adjustment:** scan an item with the device camera to add, remove or set its stock.
3. **Low-stock and expiry alerts:** shown as a sample email notification.
4. **Audit trail:** who changed an item's stock, and when (owner only).
5. **User roles:** separate owner and staff access.

## Try it
Open the live demo, or open `index.html` in a browser, and sign in with a demo account. Any password works.

| Role | Email |
|---|---|
| Owner | owner@demo.com |
| Staff | staff@demo.com |

Things to try: view the stock summary and the email notification that appears after login, open **Items** from the menu, tap the barcode icon to scan, and compare what the owner and staff menus show.

## What works and what doesn't
**This is a front end only.**
- Data lives in the browser's memory and resets when the page is reloaded.
- Login is a demo. It does not sign users in securely.
- No email is sent. The notification after login is a sample.
- Staff can currently add, edit and delete items. To make staff read-only, set `STAFF_READ_ONLY = true` in `js/data.js`.

## Files
- `index.html` page shell
- `js/data.js` sample data and all data operations (replace with Supabase later). Also holds `STAFF_READ_ONLY`.
- `js/app.js` screens, navigation and interactions
- `js/icons.js` icons from the Figma file
- `css/styles.css` styling and animations
- `assets/` logo image (`logo.png`)
