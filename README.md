# AE Coffee & Co. Inventory (front-end prototype)

HTML, CSS and JavaScript rebuild of the Figma screens. No build step.

**This is a front end only.** Data lives in the browser's memory and resets on reload.
It does not sign users in securely or send email yet.

## Barcode scanning
The scan screen uses the camera and [Quagga2](https://github.com/ericblade/quagga2) 1.13.0
to read EAN and UPC barcodes (not QR codes). It needs the `https://` site and camera permission.
A known barcode opens stock adjustment; an unknown one opens the add item form.

## Run it
Open `index.html` in a browser, or publish with GitHub Pages.

## Demo logins (any password)
| Role | Email |
|---|---|
| Owner | owner@demo.com |
| Staff | staff@demo.com |

## Publish on GitHub Pages
1. Create a new repository on GitHub.
2. Choose **Add file > Upload files** and drag in everything *inside* this folder, so `index.html` is at the top level. Commit.
3. Open **Settings > Pages**, choose **Deploy from a branch**, branch `main`, folder `/ (root)`, and save.
4. Wait a minute or two, then open the link shown on that page.

## Add the logo
In Figma, select the circular logo on the Login screen, export it as PNG (3x),
and save it as `assets/logo.png`. Until then a plain orange circle is shown.

## Animations
Modelled on the Figma prototype.
- Screen changes dissolve (about 0.3 s): the old screen fades out over the new one.
- Login fields have floating labels.
- The sample email notification drops in over a dimmed screen and lifts away after `TOAST_MS` (4.5 s, top of `js/app.js`). Touching it keeps it on screen.
- The drawer slides in and out. Reports and Items open like an accordion, and the account menu fades in.
- Dropdown menus fade in and their arrows turn. Both can stay open at once.
- The Stock Summary tab underline slides between tabs.
- Animations always play, even when the system "reduce motion" setting is on (this is a demo prototype).

## Files
- `js/data.js` sample data and all data operations (replace with Supabase later). Also holds `STAFF_READ_ONLY`.
- `js/app.js` screens, navigation and interactions
- `js/icons.js` icons from the Figma file
- `css/styles.css` styling and animations
