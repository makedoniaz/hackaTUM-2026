# Showcase website

A minimal one-page showcase of the project as a non-profit (charity) product: a real screenshot of the
extension HUD on a call, what it does, a logo carousel of the organisations we are reaching out to, the
team, and a QR code that opens the page. Static HTML/CSS/JS, no build step, no dependencies, no third-party
requests (no web fonts, CDN or analytics). The QR code is generated in the browser by `qr.js`.
Design rule: no small print. Body text is 18px or larger; only the footer is smaller.

## Edit
All changing content lives in **`content.js`**: team (name, optional photo, one-line role) and organisations
(name, logo file, display height `h`, website, `contacted`). The page says "three contacted so far, the
rest are next"; update that sentence in `index.html` when the `contacted` flags change.

Logos (`assets/logos/`) are the official files from each organisation's website. They must have a
**transparent background**: the carousel turns every logo white with a CSS filter, so a white background
becomes a white box. Fixes used so far: `agm-muenchen.svg` had its full-size white `<rect>` removed;
`aglm.png` was made from the site's JPG by converting white to transparency. Desideria was left out because
its logo file is missing the stems of the letter i.

Public page: no emails, phone numbers or private details. Listing an organisation is not an endorsement.
"Meta" is only mentioned as a target platform (footer: not affiliated).

## Look
Dark page with a white frosted-glass accent: cards and buttons use the same glass recipe as the HUD's `.glass`
(`extension/hud.js`), kept in the `--glass-*` variables in `styles.css`. No yellow/amber.

## Sponsor card and team photos
The sponsor card says the project is sponsored by IMC. Its fact (IMC pledged $30M to Room to Read through 2028,
~5.7M children in Africa and India) is from [Room to Read](https://roomtoread.org/the-latest/imc-annual-trading-gaming-day-benefits-room-to-read).
The photo `assets/imc-room-to-read.jpg` is from [IMC's foundation page](https://imc.com/eu/foundation/), resized,
credited in the footer. Team photos are 256x256 square crops in `assets/members/<name>.jpg`.

## Hero screenshot (`assets/call-demo.jpg`)
A real render of `extension/hud.js` over a mock call. `tools/call-mock.html` loads the HUD with a stubbed
`chrome.runtime` and sends it a `context_update` shaped exactly like the engine's (see
`contracts/ws_messages.schema.json`). The face box came from the engine's own InsightFace detector.
To regenerate (e.g. after HUD changes, or with your own photo as `tools/call-photo.jpg`, 1920x1080;
update `PHOTO.face` in the mock if the face moves):
```
backend/.venv/Scripts/python -m http.server 8011 --bind 127.0.0.1      # from the repo root
SIZE=960x570 DPR=2.6667 node showcase/tools/shoot.mjs call-demo.png    # 2560x1520 output; the small viewport keeps HUD text readable
```
then convert to JPG into `showcase/assets/call-demo.jpg`.

Photo credit (required by the licence, already in the footer): "Older woman enjoying a video call at home
while smiling and expressing gratitude" by Shixart1985, CC BY 2.0, via Wikimedia Commons; cropped, interface added.

## More call screenshots (`assets/call-demo-<name>.jpg`)
Five more people with their own facts, defined in `tools/scenarios.js` (people and facts are fictional).
Render one with `URL="http://127.0.0.1:8011/showcase/tools/call-mock.html?s=thomas" node showcase/tools/shoot.mjs thomas.png`.
Each photo is a 1920x1080 crop (`tools/call-photo-<name>.jpg`) and its face box comes from the engine's InsightFace detector.
All photos are by Shixart1985, CC BY 2.0, via Wikimedia Commons; cropped, interface added. If you publish one,
credit it on the page like the hero photo:
- thomas: [Handsome senior bearded man looking at camera](https://commons.wikimedia.org/wiki/File:Handsome_senior_bearded_man_looking_at_camera.jpg)
- elena: [Woman sits in a chair and smiles while video chatting](https://commons.wikimedia.org/wiki/File:Woman_sits_in_a_chair_and_smiles_while_video_chatting.jpg)
- georg: [Elderly man holding a cat closeup](https://commons.wikimedia.org/wiki/File:Elderly_man_holding_a_cat_closeup.jpg)
- sofia: [Happy female doctor working on laptop and looking at camera](https://commons.wikimedia.org/wiki/File:Happy_female_doctor_working_on_laptop_and_looking_at_camera.jpg)
- lukas: [Young man enjoying a cold drink while working on a laptop in a modern cafe](https://commons.wikimedia.org/wiki/File:Young_man_enjoying_a_cold_drink_while_working_on_a_laptop_in_a_modern_cafe.jpg)

## Name widgets for slides (`assets/widgets/widget-<name>.png`)
Just the HUD's name card ("Lukas · Your grandson"), as transparent PNGs with the drop shadow, for presentation
animations; `widget-anchor.png` is the app-name card for the end. They are real renders of `extension/hud.js` via
`tools/widget.html`. The avatar is a square face crop of the person's call photo (`tools/avatars/<name>.jpg`;
same photo credits as above). With the repo root served on :8011:
```
node showcase/tools/shoot-widget.mjs showcase/assets/widgets maria thomas elena georg sofia lukas anchor
```
Add `:full` to a name (e.g. `lukas:full`) to include the fact cards.

## Run locally
```
cd showcase
../backend/.venv/Scripts/python -m http.server 8010 --bind 127.0.0.1
```
Open http://127.0.0.1:8010. (Opening `index.html` directly also works; the QR then points to `project.repo`.)

## QR code
By default the QR encodes the page's own address, so it is correct wherever the site is hosted.
To pin a URL (e.g. when presenting from a laptop), set `qrUrl` in `content.js`.
Full-screen QR for the booth or a slide: press **Q**, click **Scan**, or open `index.html#qr`.

## Deploy
Any static host works (GitHub Pages, Netlify, Vercel): upload the `showcase/` folder as is
(`tools/` is not needed online).
