# Showcase website

A minimal one-page showcase of the project as a non-profit (charity) product: a real screenshot of the
extension HUD on a call, what it does, a logo carousel of the organisations we are reaching out to, the
sponsor (IMC) and the team. Static HTML/CSS/JS, no build step, no dependencies, no third-party
requests (the one web font is self-hosted; no CDN or analytics).
Design rule: no small print. Body text is 18px or larger; only the footer is smaller.

## Edit
All changing content lives in **`content.js`**: team (name, optional photo, one-line role, optional `linkedin` profile
URL shown as a "LinkedIn" pill under the role; only `https://…linkedin.com/` URLs are rendered) and organisations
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
Same fonts and colours as the pitch deck (`pitch.html`): **Plus Jakarta Sans** for all text (headings weight 500,
no serif, no italics; the hero accent is an upright weight-600 silver gradient) and the deck's theme tokens
(`--bg`, `--ink`, `--ink-2`, `--ink-3`, `--line`, `--glass-*`) at the top of `styles.css`. Keep the two in sync.
The font is self-hosted in `assets/fonts/` (latin + latin-ext variable woff2 from Google Fonts, SIL OFL, licence
in `assets/fonts/OFL.txt`), so the page still makes no third-party requests.
Dark page with a white frosted-glass accent: the hero call frame and buttons use the deck's glass recipe (the
HUD's `.glass` from `extension/hud.js`, tuned). No yellow/amber.
The sponsor and team sections sit directly on the page (no card).

## Sponsor and team photos
The sponsor section says the project is sponsored by IMC, with one line about IMC's giving ("health and education
programmes", per IMC's own foundation pages; no public IMC link to dementia was found, so none is claimed).
The photo `assets/imc-office.jpg` is from [IMC's foundation page](https://imc.com/eu/foundation/) (an IMC employee
at her desk; chosen over the busier, more colourful classroom photo), resized, shown in its original colours, credited in the footer. Team photos are portrait or square crops in
`assets/members/<name>.jpg`, shown as centred circles with the name and role underneath (`app.js`).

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

## Memory graph page (`graph.html`)
An interactive copy of the caregiver dashboard's memory graph (`dashboard/graph.js`), linked from the nav
("Try the memory graph"). It runs fully static on a fictional family in `graph/mock-data.js` (same shape as
the backend's `GET /api/profiles` and `GET /api/graph`; same people as `tools/scenarios.js`, no photos, so
nodes show initials). Visitors can drag nodes, zoom, click a person or memory for details, and filter; the
"Try:" buttons run example searches that light up the shared-keyword bridges (Lake Garda, Sunday, Plum cake).
- `graph/graph.js`: the dashboard engine with the backend calls and dashboard-only links removed. Physics,
  layout and drawing are unchanged, so improvements there can be ported in either direction.
- `graph/helpers.js`: the few helpers it needs from `dashboard/app.js`.
- `graph/graph.css`: the dashboard's graph styles, scoped under `.graph-app`, with larger inspector text.

To change the example, edit `graph/mock-data.js`: a person's parent in the tree comes from the relationship text
("Elena's son" hangs off Elena, "Your ..." off the centre), and facts that share a keyword get a bridge.

## Run locally
```
cd showcase
../backend/.venv/Scripts/python -m http.server 8010 --bind 127.0.0.1
```
Open http://127.0.0.1:8010. (Opening `index.html` directly also works.)

## Hosting
Live at **https://cme-showcase.pages.dev** (Cloudflare Pages, free; GitHub Pages is out because the repo is private).
One-time `wrangler login`, then from the repo root:
```
bash showcase/deploy.sh            # optional arg: project name (default cme-showcase)
```
The script uploads only the git-tracked files `index.html` and `graph.html` use (allowlist in `deploy.sh`), so untracked
photos, `tools/`, `animation.html` and the per-person call photos (which need an on-page credit first) stay offline.
Add a file to the allowlist when the page starts using it, and commit new photos before deploying.
Unknown URLs fall back to the main page.
