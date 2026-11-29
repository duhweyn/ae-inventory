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

## Barcode scanning
The scan screen uses the camera and [Quagga2](https://github.com/ericblade/quagga2) 1.13.0 to read EAN and UPC barcodes (not QR codes). It needs the `https://` site and camera permission. A known barcode opens stock adjustment; an unknown one opens the add item form. The demo items use sample barcodes, so use **Sample scan existing item** or **Type barcode** to try it without a physical product.

## Animations
Modelled on the Figma prototype.
- Screen changes dissolve (about 0.3 s): the old screen fades out over the new one.
- Login fields have floating labels.
- The sample email notification drops in over a dimmed screen and lifts away after `TOAST_MS` (4.5 s, top of `js/app.js`). Touching it keeps it on screen.
- The drawer slides in and out. Reports and Items open like an accordion, and the account menu fades in.
- Dropdown menus fade in and their arrows turn. Both can stay open at once.
- The Stock Summary tab underline slides between tabs.
- Animations always play, even when the system "reduce motion" setting is on (this is a demo prototype).

## Planned build
The prototype is designed so the data layer can be swapped for a real backend later. The planned stack is Supabase (database and login), Brevo (alert emails) and GitHub Pages (hosting).

## Publish on GitHub Pages
1. Create a new repository on GitHub.
2. Choose **Add file > Upload files** and drag in everything *inside* this folder, so `index.html` is at the top level. Commit.
3. Open **Settings > Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. Wait a minute or two, then open the link shown on that page.

## Add the logo
In Figma, select the circular logo on the Login screen, export it as PNG (3x), and save it as `assets/logo.png`. Until then a plain orange circle is shown.

## Files
- `index.html` page shell
- `js/data.js` sample data and all data operations (replace with Supabase later). Also holds `STAFF_READ_ONLY`.
- `js/app.js` screens, navigation and interactions
- `js/icons.js` icons from the Figma file
- `css/styles.css` styling and animations
- `assets/` logo image (`logo.png`)
