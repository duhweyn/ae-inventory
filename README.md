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

## Files
- `js/data.js` sample data and all data operations (replace with Supabase later). Also holds `STAFF_READ_ONLY`.
- `js/app.js` screens, navigation and interactions
- `js/icons.js` icons from the Figma file
- `css/styles.css` styling
