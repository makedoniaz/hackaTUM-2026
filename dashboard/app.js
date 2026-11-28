"use strict";
const view = document.getElementById("view");
const toastBox = document.getElementById("toasts");
let pollTimer = null;
const editing = new Set(); // pending-update ids being edited; protects drafts from the poll refresh

// ---------------------------------------------------------------- helpers
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (v !== false && v != null) el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null) el.append(kid);
  return el;
}

// Inline icons (stroke paths, 24x24). Constant strings only.
const ICONS = {
  alert: '<circle cx="12" cy="12" r="10"/><path d="M12 8v4M12 16h.01"/>',
  arrowLeft: '<path d="M19 12H5M12 19l-7-7 7-7"/>',
  arrowRight: '<path d="M5 12h14M12 5l7 7-7 7"/>',
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  camera: '<path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3z"/><circle cx="12" cy="13" r="3"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevronLeft: '<path d="m15 18-6-6 6-6"/>',
  chevronRight: '<path d="m9 18 6-6-6-6"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  inbox: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  lock: '<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>',
  message: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  sparkle: '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
};
function icon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "icon");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = ICONS[name];
  return s;
}

function toast(msg, isErr) {
  const el = h("div", { class: "toast" + (isErr ? " err" : "") }, icon(isErr ? "alert" : "check"), h("span", {}, msg));
  toastBox.append(el);
  setTimeout(() => { el.classList.add("out"); setTimeout(() => el.remove(), 250); }, isErr ? 6000 : 3500);
}

async function api(path, opts) {
  const res = await fetch("/api" + path, opts);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
    } catch {}
    throw new Error(detail);
  }
  return res.status === 204 ? null : res.json();
}

const json = (body) => ({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const patchJson = (body) => ({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatBirthday(raw) {
  if (!raw) return null;
  const parts = raw.split("-").map(Number);
  if (parts.length === 3) return `${parts[2]} ${MONTHS[parts[1] - 1] || ""} ${parts[0]}`.trim();
  if (parts.length === 2) return `${parts[1]} ${MONTHS[parts[0] - 1] || ""}`.trim();
  return raw;
}
function birthdayInputValue(raw) {
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  if (/^\d{2}-\d{2}$/.test(raw)) return `${new Date().getFullYear()}-${raw}`;
  return "";
}
const parseKeywords = (s) => s.split(",").map((w) => w.trim()).filter(Boolean);
const initials = (name) => name.trim().split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;
const objectUrls = new WeakMap();
const urlOf = (file) => objectUrls.get(file) || (objectUrls.set(file, URL.createObjectURL(file)), objectUrls.get(file));

function ago(iso) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return iso;
  const min = (Date.now() - t) / 60000;
  if (min < 1) return "just now";
  if (min < 60) return `${Math.floor(min)} min ago`;
  if (min < 60 * 24) return plural(Math.floor(min / 60), "hour") + " ago";
  if (min < 60 * 48) return "yesterday";
  if (min < 60 * 24 * 30) return `${Math.floor(min / 1440)} days ago`;
  return new Date(t).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}
const lastSpoken = (p) => p.is_self ? "Patient profile" : p.last_spoken ? "Last spoke " + ago(p.last_spoken) : "Not spoken yet";

function avatar(p, size) {
  return p.photos && p.photos.length
    ? h("img", { class: "avatar " + size, src: p.photos[0].url, alt: "" })
    : h("div", { class: "avatar " + size, "aria-hidden": "true" }, initials(p.name));
}

async function guard(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}

// ------------------------------------------------------------ UI building blocks
function pageHeader(title, lede, ...actions) {
  return h("header", { class: "page-head" },
    h("div", {}, h("h1", {}, title), lede ? h("p", { class: "lede" }, lede) : null),
    actions.length ? h("div", { class: "row-actions" }, actions) : null);
}

// Centred single column for form-like pages ("sm" for the Add person wizard).
const narrow = (size, ...kids) => h("div", { class: "narrow " + size }, kids);

function stateBlock(kind, iconName, title, body, ...actions) {
  return h("div", { class: "state " + kind },
    h("div", { class: "state-icon" }, icon(iconName)),
    h("h2", {}, title), body ? h("p", {}, body) : null,
    actions.length ? h("div", { class: "row-actions center" }, actions) : null);
}

const loadingBlock = () => h("div", { class: "state loading", role: "status" }, h("div", { class: "spinner" }), "Loading…");

const errorBlock = (e) => stateBlock("error", "alert", "Couldn't load this page", e.message,
  h("button", { type: "button", class: "btn", onclick: () => route() }, "Try again"));

function banner(kind, iconEl, title, body) {
  return h("div", { class: "banner " + kind, role: kind === "error" ? "alert" : "status" },
    iconEl, h("div", {}, h("strong", {}, title), body ? h("p", {}, body) : null));
}

// Labelled form field with optional hint and an inline error slot. Returns the wrapper; call .setError(msg).
let fieldSeq = 0;
function field(label, control, { hint, optional, hideLabel } = {}) {
  const id = control.id || (control.id = "f" + ++fieldSeq);
  const hintEl = hint ? h("p", { class: "hint", id: id + "-hint" }, hint) : null;
  const err = h("p", { class: "field-error", id: id + "-err", hidden: true });
  control.setAttribute("aria-describedby", [hintEl && hintEl.id, err.id].filter(Boolean).join(" "));
  const wrap = h("div", { class: "field" },
    h("label", { for: id, ...(hideLabel && { class: "sr-only" }) }, label, optional ? h("span", { class: "optional" }, " (optional)") : null),
    control, hintEl, err);
  wrap.setError = (msg) => {
    err.replaceChildren(...(msg ? [icon("alert"), msg] : []));
    err.hidden = !msg;
    if (msg) control.setAttribute("aria-invalid", "true"); else control.removeAttribute("aria-invalid");
  };
  control.addEventListener("input", () => wrap.setError(null));
  return wrap;
}

// Accessible confirmation dialog. Resolves true when the user confirms. Cancel has focus by default.
function confirmDialog({ title, body, confirm }) {
  return new Promise((resolve) => {
    const dlg = h("dialog", { class: "modal", "aria-labelledby": "dlg-title" },
      h("h2", { id: "dlg-title" }, title),
      h("p", {}, body),
      h("form", { method: "dialog", class: "row-actions end" },
        h("button", { class: "btn ghost", value: "cancel" }, "Cancel"),
        h("button", { class: "btn danger", value: "ok" }, icon("trash"), confirm)));
    dlg.addEventListener("close", () => { resolve(dlg.returnValue === "ok"); dlg.remove(); });
    document.body.append(dlg);
    dlg.showModal();
  });
}

function filePicker(label, onFiles, multiple) {
  const input = h("input", { type: "file", accept: "image/*", multiple, class: "sr-only",
    onchange: () => { onFiles([...input.files]); input.value = ""; } });
  return h("label", { class: "btn" }, icon("upload"), label, input);
}

// ----------------------------------------------------------------- camera
let cameraStream = null;
function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop());
  cameraStream = null;
}

// "Take photo" button: asks for camera access, shows a live preview, and hands a JPEG File to onCapture.
// getUserMedia only works on https or http://localhost, which is how the backend serves this page.
// `extra` controls (e.g. an upload button) sit next to "Take photo" while the camera is closed.
function cameraWidget(onCapture, { guide } = {}, ...extra) {
  const box = h("div", { class: "camera" });
  const open = h("button", { type: "button", class: "btn", onclick: () => start() }, icon("camera"), "Take photo");
  const idle = h("div", { class: "row-actions" }, open, ...extra);
  box.append(idle);
  box.close = () => { stopCamera(); box.replaceChildren(idle); };   // lets the caller shut the camera (e.g. wizard step change)

  async function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return toast("Camera not available. Open this page via http://localhost:8000/caregiver", true);
    stopCamera();
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    } catch (e) {
      return toast(e.name === "NotAllowedError" ? "Camera permission was denied" : "Could not open camera: " + e.message, true);
    }
    const video = h("video", { autoplay: true, playsinline: true, muted: true, "aria-label": "Camera preview" });
    video.srcObject = cameraStream;
    const close = () => { box.close(); open.focus(); };
    const snap = h("button", { type: "button", class: "btn primary", onclick: () => {
      if (!video.videoWidth) return toast("Camera is still starting, try again", true);
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return toast("Could not capture photo", true);
        onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
        close();
      }, "image/jpeg", 0.92);
    } }, icon("camera"), "Capture");
    box.replaceChildren(
      h("div", { class: "camera-frame" + (guide ? " guide" : "") }, video),
      h("div", { class: "row-actions" }, snap, h("button", { type: "button", class: "btn ghost", onclick: close }, "Cancel")));
    snap.focus();
  }
  return box;
}

// ----------------------------------------------------------------- router
const routes = { people: renderPeople, add: renderAdd, pending: renderPending, calendar: renderCalendar, "asr-test": renderAsrTest };  // asr-test.js
const titles = { people: "People", add: "Add person", pending: "Pending updates", calendar: "Calendar", "asr-test": "Speech test" };
let firstRoute = true;

function route() {
  clearInterval(pollTimer);
  stopCamera();
  editing.clear();
  let [, name = "people", arg] = location.hash.split("/");
  if (!routes[name]) name = "people";
  document.querySelectorAll(".nav a").forEach((a) =>
    a.dataset.route === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  document.title = `${titles[name]} · Anchor`;
  view.replaceChildren();
  view.setAttribute("aria-busy", "true");
  const spin = setTimeout(() => view.replaceChildren(loadingBlock()), 150);   // no flash on fast loads
  routes[name](arg)
    .catch((e) => view.replaceChildren(errorBlock(e)))
    .finally(() => { clearTimeout(spin); view.removeAttribute("aria-busy"); });
  if (!firstRoute) { view.focus({ preventScroll: true }); scrollTo(0, 0); }
  firstRoute = false;
}
addEventListener("hashchange", route);

// ----------------------------------------------------------------- people
async function renderPeople(profileId) {
  if (profileId) return renderProfile(profileId);
  const profiles = await api("/profiles");
  const addBtn = h("a", { class: "btn primary", href: "#/add" }, icon("plus"), "Add person");
  if (!profiles.length) {
    return view.replaceChildren(pageHeader("People", "Everyone the glasses can recognise."),
      stateBlock("empty", "users", "No one enrolled yet",
        "Start with the people your loved one sees most often, like close family.", addBtn));
  }
  view.replaceChildren(
    pageHeader("People", `${profiles.length} ${profiles.length === 1 ? "person" : "people"} enrolled`, addBtn),
    h("div", { class: "people-grid" }, profiles.map(personCard)));
}

function personCard(p) {
  const shown = p.facts.slice(0, 3);
  const more = p.facts.length - shown.length;
  return h("article", { class: "card person" },
    h("div", { class: "person-head" }, avatar(p, "md"),
      h("div", { class: "person-id" },
        h("h2", { class: "person-name" }, h("a", { class: "stretched", href: "#/people/" + p.id }, p.name)),
        h("p", { class: "muted" }, p.relationship)),
      p.is_self ? h("span", { class: "tag accent" }, "Self") : null),
    h("p", { class: "meta" }, icon("clock"), lastSpoken(p)),
    p.facts.length
      ? h("ul", { class: "fact-preview", "aria-label": "Facts" },
          shown.map((f) => h("li", {}, f.display_text)),
          more > 0 ? h("li", { class: "more" }, `+${more} more`) : null)
      : h("p", { class: "empty-line" }, "No facts yet"),
    h("footer", { class: "person-foot" },
      h("span", { class: "muted small" },
        `${plural(p.facts.length, "fact")} · ${plural(p.photos.length, "photo")} · ${plural(p.embedding_count, "embedding")}`),
      h("button", { type: "button", class: "icon-btn danger", title: "Delete person", "aria-label": `Delete ${p.name}`,
        onclick: (e) => deletePerson(e.currentTarget, p, () => route()) }, icon("trash"))));
}

function deletePerson(btn, p, after) {
  return guard(btn, async () => {
    const ok = await confirmDialog({
      title: `Delete ${p.name}?`,
      body: "This removes their face embeddings, facts and photos. The glasses will stop recognising them. This can't be undone.",
      confirm: "Delete person" });
    if (!ok) return;
    await api("/profiles/" + p.id, { method: "DELETE" });
    toast(`${p.name} deleted`);
    after();
  });
}

async function renderProfile(id) {
  const p = (await api("/profiles")).find((x) => x.id === id);
  if (!p) { location.hash = "#/people"; return; }
  const reload = () => renderProfile(id);
  document.title = `${p.name} · Anchor`;

  // Facts
  const factList = p.facts.length
    ? h("ul", { class: "facts" }, p.facts.map((f) => h("li", { class: "fact" },
        h("div", { class: "fact-body" },
          h("p", { class: "fact-text" }, f.display_text),
          h("div", { class: "chips" },
            f.trigger_keywords.map((k) => h("span", { class: "chip" }, k)),
            h("span", { class: "fact-meta" }, `${f.category} · ${f.source === "post_call" ? "from a call" : "added by caregiver"}`))),
        h("button", { type: "button", class: "icon-btn danger", title: "Delete fact", "aria-label": "Delete fact: " + f.display_text,
          onclick: (e) => guard(e.currentTarget, async () => {
            const ok = await confirmDialog({ title: "Delete this fact?",
              body: `“${f.display_text}” will no longer appear on the glasses.`, confirm: "Delete fact" });
            if (!ok) return;
            await api("/facts/" + f.id, { method: "DELETE" });
            toast("Fact deleted"); await reload();
          }) }, icon("trash")))))
    : h("p", { class: "empty-line" }, "No facts yet. Add the first one below.");

  const text = h("input", { type: "text", placeholder: "e.g. Max is Lukas's Golden Retriever" });
  const kw = h("input", { type: "text", placeholder: "max, dog" });
  const cat = h("input", { type: "text", value: "general", list: "fact-categories" });
  const fText = field("Fact", text);
  const fKw = field("Trigger keywords", kw, { hint: "Comma separated. Hearing one of these shows the fact." });
  const addFact = h("button", { type: "submit", class: "btn primary" }, icon("plus"), "Add fact");
  const factForm = h("form", { class: "subform", novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (!text.value.trim()) { fText.setError("Write the fact first."); return text.focus(); }
      guard(addFact, async () => {
        await api(`/profiles/${id}/facts`, json({
          display_text: text.value, trigger_keywords: parseKeywords(kw.value), category: cat.value || "general" }));
        toast("Fact added"); await reload();
      });
    } },
    h("h3", { class: "section-label" }, "Add a fact"),
    fText,
    h("div", { class: "field-row" }, fKw, field("Category", cat)),
    h("datalist", { id: "fact-categories" },
      ["general", "family", "pet", "work", "location", "hobby"].map((c) => h("option", { value: c }))),
    h("div", { class: "row-actions" }, addFact));

  // Display photos
  const thumbs = p.photos.length
    ? h("ul", { class: "thumbs" }, p.photos.map((ph) => h("li", { class: "thumb" },
        h("img", { src: ph.url, alt: ph.caption || `Photo of ${p.name}`, loading: "lazy" }),
        ph.caption ? h("span", { class: "thumb-cap", "aria-hidden": "true" }, ph.caption) : null,
        h("button", { type: "button", class: "icon-btn overlay", title: "Delete photo",
          "aria-label": "Delete photo" + (ph.caption ? ": " + ph.caption : ""),
          onclick: (e) => guard(e.currentTarget, async () => {
            const ok = await confirmDialog({ title: "Delete this photo?",
              body: "It will no longer be shown on the glasses.", confirm: "Delete photo" });
            if (!ok) return;
            await api("/photos/" + ph.id, { method: "DELETE" });
            toast("Photo deleted"); await reload();
          }) }, icon("x")))))
    : h("p", { class: "empty-line", style: "margin-bottom:16px" }, "No display photos yet.");

  let staged = null;   // photo picked from the camera or disk, waiting for "Save photo"
  const caption = h("input", { type: "text", placeholder: "e.g. Max at the lake" });
  const fCaption = field("Caption", caption, { optional: true });
  const stage = h("div", { class: "photo-stage" });
  const savePhoto = h("button", { type: "button", class: "btn primary", onclick: (e) => guard(e.currentTarget, async () => {
    const fd = new FormData();
    fd.append("photo", staged);
    if (caption.value) fd.append("caption", caption.value);
    await api(`/profiles/${id}/photos`, { method: "POST", body: fd });
    toast("Photo added"); await reload();
  }) }, icon("check"), "Save photo");
  const setStaged = (file) => {
    staged = file || null;
    stage.replaceChildren(...(staged ? [
      h("figure", { class: "preview" }, h("img", { src: urlOf(staged), alt: "New photo preview" })),
      fCaption,
      h("div", { class: "row-actions" }, savePhoto,
        h("button", { type: "button", class: "btn ghost", onclick: () => setStaged(null) }, "Discard")),
    ] : []));
    if (staged) caption.focus();
  };
  const picker = cameraWidget(setStaged, {}, filePicker("Upload", (fs) => setStaged(fs[0])));

  const starters = p.conversation_starters.length
    ? h("ul", { class: "starters" }, p.conversation_starters.map((s) => h("li", {}, icon("message"), s)))
    : h("p", { class: "empty-line" }, "None added.");

  // Birthday editor
  const bdayInput = h("input", { type: "date", value: birthdayInputValue(p.birthday) });
  const saveBdayBtn = h("button", { type: "submit", class: "btn primary" }, icon("check"), "Save birthday");
  const clearBdayBtn = p.birthday
    ? h("button", { type: "button", class: "btn ghost", onclick: (e) => guard(e.currentTarget, async () => {
        await api(`/profiles/${id}`, patchJson({ birthday: null }));
        toast("Birthday removed"); await reload();
      }) }, "Clear")
    : null;
  const bdayForm = h("form", { class: "bday-form", onsubmit: (e) => {
      e.preventDefault();
      guard(saveBdayBtn, async () => {
        await api(`/profiles/${id}`, patchJson({ birthday: bdayInput.value || null }));
        toast(bdayInput.value ? "Birthday saved" : "Birthday removed");
        await reload();
      });
    } },
    field("Birthday", bdayInput, { optional: true, hint: "Shows a reminder in the top-left corner when they appear on screen on this day." }),
    h("div", { class: "row-actions" }, saveBdayBtn, clearBdayBtn));

  view.replaceChildren(
    h("a", { class: "back", href: "#/people" }, icon("arrowLeft"), "All people"),
    h("header", { class: "profile-head" }, avatar(p, "xl"),
      h("div", { class: "profile-id" },
        h("h1", {}, p.name),
        h("p", { class: "lede" }, p.relationship),
        h("div", { class: "chips" },
          p.is_self ? h("span", { class: "tag accent" }, "Self") : null,
          p.birthday ? h("span", { class: "tag" }, icon("calendar"), "Birthday " + formatBirthday(p.birthday)) : null,
          h("span", { class: "tag" }, icon("clock"), lastSpoken(p)),
          h("span", { class: "tag" }, icon("user"), plural(p.embedding_count, "face embedding")))),
      h("button", { type: "button", class: "btn danger-ghost",
        onclick: (e) => deletePerson(e.currentTarget, p, () => (location.hash = "#/people")) }, icon("trash"), "Delete person")),
    h("div", { class: "profile-grid" },
      h("section", { class: "card", "aria-labelledby": "facts-h" },
        h("div", { class: "card-head" }, h("h2", { id: "facts-h" }, "Facts"), h("span", { class: "count" }, p.facts.length)),
        factList, factForm),
      h("div", { class: "stack" },
        h("section", { class: "card", "aria-labelledby": "photos-h" },
          h("div", { class: "card-head" }, h("h2", { id: "photos-h" }, "Display photos"), h("span", { class: "count" }, p.photos.length)),
          thumbs, picker, stage),
        h("section", { class: "card", "aria-labelledby": "bday-h" },
          h("h2", { id: "bday-h" }, "Birthday"), bdayForm),
        h("section", { class: "card", "aria-labelledby": "starters-h" },
          h("h2", { id: "starters-h" }, "Conversation starters"), starters))));
}

// -------------------------------------------------------------------- add
const MAX_PHOTOS = 3;

async function renderAdd() {
  const name = h("input", { type: "text", autocomplete: "off", placeholder: "Lukas Weber" });
  const rel = h("input", { type: "text", autocomplete: "off", placeholder: "Your Grandson" });
  const bday = h("input", { type: "date" });
  const isSelf = h("input", { type: "checkbox" });
  const starters = h("textarea", { rows: 4, placeholder: "How is Max doing?\nHow was the football match?" });
  const fName = field("Name", name);
  const fRel = field("Relationship", rel);
  const fBday = field("Birthday", bday);
  const fStarters = field("Conversation starters", starters, { hideLabel: true });   // the step title already says it

  // Face photos: camera shots and uploads share one list (max 3).
  let photos = [];
  const slots = h("ul", { class: "slots" });
  const counter = h("span", { class: "count" });
  const photoErr = h("p", { class: "field-error", hidden: true, style: "margin-top:12px" });
  const setPhotoErr = (msg) => { photoErr.replaceChildren(...(msg ? [icon("alert"), msg] : [])); photoErr.hidden = !msg; };
  const addPhotos = (files) => {
    const room = MAX_PHOTOS - photos.length;
    if (files.length > room) toast(room > 0 ? `Only ${plural(room, "more photo")} fit` : `Maximum ${MAX_PHOTOS} photos`, true);
    photos.push(...files.slice(0, Math.max(room, 0)));
    setPhotoErr(null); drawSlots();
  };
  function drawSlots() {
    slots.replaceChildren(...Array.from({ length: MAX_PHOTOS }, (_, i) => photos[i]
      ? h("li", { class: "slot filled" },
          h("img", { src: urlOf(photos[i]), alt: `Face photo ${i + 1}` }),
          h("button", { type: "button", class: "icon-btn overlay", title: "Remove photo", "aria-label": `Remove face photo ${i + 1}`,
            onclick: () => { photos.splice(i, 1); drawSlots(); } }, icon("x")))
      : h("li", { class: "slot", "aria-hidden": "true" }, icon("user"), `Photo ${i + 1}`)));
    counter.textContent = `${photos.length} / ${MAX_PHOTOS}`;
  }
  drawSlots();
  const picker = cameraWidget((f) => addPhotos([f]), { guide: true }, filePicker("Upload photos", addPhotos, true));

  // Wizard: one step at a time, flicking sideways between them (swipe on touch). Each step validates before
  // moving on; Enter in a text field means "Next".
  const steps = [
    { title: "Who is this?",
      body: [fName, fRel, fBday,
        h("label", { class: "check" }, isSelf, h("span", {}, "This is the patient"))],
      validate() {
        const invalid = [];
        if (!name.value.trim()) { fName.setError("Enter a name."); invalid.push(name); }
        if (!rel.value.trim()) { fRel.setError("Enter a relationship."); invalid.push(rel); }
        return invalid[0];
      } },
    { title: h("span", { class: "step-title-row" }, "Face photos", counter),
      body: [picker, slots, photoErr],
      validate() {
        if (photos.length) return null;
        setPhotoErr("Add at least one photo.");
        return picker.querySelector("button");
      } },
    { title: "Conversation starters", body: [fStarters], validate: () => null },
  ];
  const last = steps.length - 1;
  let current = 0;
  let moving = false;

  const panels = steps.map((s, i) => h("fieldset", { class: "step", hidden: i !== 0 },
    h("legend", { tabindex: "-1" },
      h("span", { class: "sr-only" }, `Step ${i + 1} of ${steps.length}: `), s.title),
    h("div", { class: "step-body" }, s.body)));
  const dots = h("div", { class: "wizard-dots", "aria-hidden": "true" }, steps.map(() => h("span")));

  const back = h("button", { type: "button", class: "btn ghost wizard-back", onclick: () => go(current - 1) }, icon("arrowLeft"), "Back");
  const submit = h("button", { type: "submit", class: "btn primary lg wizard-next" });

  function settle(focus) {
    [...dots.children].forEach((d, n) => d.classList.toggle("on", n === current));
    back.hidden = current === 0;
    submit.replaceChildren(...(current === last ? ["Enrol person"] : ["Next", icon("arrowRight")]));
    if (!focus) return;
    const first = panels[current].querySelector("input:not([type=checkbox]), textarea");
    (first || panels[current].querySelector("legend")).focus({ preventScroll: true });
    if (form.getBoundingClientRect().top < 0) form.scrollIntoView({ behavior: "smooth", block: "start" });
  }
  function go(i, focus = true) {
    if (moving || i === current || i < 0 || i > last) return;
    if (current === 1) picker.close();   // don't leave the camera running on a hidden step
    const out = panels[current], inn = panels[i], dir = Math.sign(i - current);
    current = i;
    const show = () => { out.hidden = true; inn.hidden = false; settle(focus); };
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return show();
    moving = true;
    out.animate([{ transform: "none", opacity: 1 }, { transform: `translateX(${-56 * dir}px)`, opacity: 0 }],
      { duration: 170, easing: "cubic-bezier(0.4, 0, 1, 1)" }).onfinish = () => {
      show();
      inn.animate([{ transform: `translateX(${56 * dir}px)`, opacity: 0 }, { transform: "none", opacity: 1 }],
        { duration: 360, easing: "cubic-bezier(0.22, 1, 0.36, 1)" }).onfinish = () => { moving = false; };
    };
  }

  const form = h("form", { class: "card form-card wizard", novalidate: true, onsubmit: (e) => {
      e.preventDefault();
      if (moving) return;
      const invalid = steps[current].validate();
      if (invalid) return invalid.focus();
      if (current < last) return go(current + 1);
      guard(submit, async () => {
        const fd = new FormData();
        fd.append("name", name.value);
        fd.append("relationship", rel.value);
        fd.append("is_self", isSelf.checked);
        if (bday.value) fd.append("birthday", bday.value);
        fd.append("conversation_starters", JSON.stringify(starters.value.split("\n").map((s) => s.trim()).filter(Boolean)));
        for (const f of photos) fd.append("photos", f);
        const p = await api("/profiles", { method: "POST", body: fd });
        stopCamera();
        showEnrolled(p);
      });
    } },
    ...panels,
    h("div", { class: "form-foot" }, back, dots, submit));
  settle(false);

  // Swipe left = Next (validated like the button), swipe right = Back. Touch only, mostly-horizontal gestures.
  let touch = null;
  form.addEventListener("touchstart", (e) => { touch = e.touches.length === 1 ? e.touches[0] : null; }, { passive: true });
  form.addEventListener("touchend", (e) => {
    if (!touch) return;
    const t = e.changedTouches[0], dx = t.clientX - touch.clientX, dy = t.clientY - touch.clientY;
    touch = null;
    if (Math.abs(dx) < 60 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    if (dx < 0 && current < last) form.requestSubmit();
    else if (dx > 0) go(current - 1);
  });

  view.replaceChildren(narrow("sm", pageHeader("Add person"), form));
}

function showEnrolled(p) {
  const title = h("h2", { tabindex: "-1" }, `${p.name} is enrolled`);
  view.replaceChildren(narrow("sm",
    pageHeader("Add person"),
    h("div", { class: "state success", role: "status" },
      h("div", { class: "state-icon" }, icon("check")),
      title,
      h("div", { class: "row-actions center" },
        h("a", { class: "btn primary", href: "#/people/" + p.id }, "Open profile"),
        h("button", { type: "button", class: "btn", onclick: () => route() }, icon("plus"), "Add another")))));
  title.focus();
}

// ---------------------------------------------------------------- pending
async function renderPending() {
  const box = h("div", { class: "pending" });
  view.replaceChildren(narrow("md",
    pageHeader("Pending updates", "Facts suggested from recent calls. Nothing reaches the glasses until you approve it."),
    box));
  const refresh = async () => {
    const active = document.activeElement;
    if (editing.size || (box.contains(active) && active.matches("input, textarea"))) return;
    const data = await api("/pending-updates");
    updateBadge(data.updates.length);
    box.replaceChildren(
      ...[extractionBanner(data)].filter(Boolean),   // replaceChildren would render null as text
      data.updates.length
        ? h("div", { class: "pending-list" }, data.updates.map(pendingCard))
        : stateBlock("empty", "check", "All caught up", "New suggestions show up here shortly after a call ends."));
  };
  await refresh();
  pollTimer = setInterval(() => refresh().catch(() => {}), 3000);
}

function extractionBanner({ status, error }) {
  if (error || status === "error")
    return banner("error", icon("alert"), "Fact extraction failed", error || "Unknown error.");
  if (status === "extracting")
    return banner("info", h("div", { class: "spinner", "aria-hidden": "true" }),
      "Reviewing the last call…", "New suggestions will appear here in a moment.");
  if (status && status !== "idle") return banner("info", icon("sparkle"), "Call extraction: " + status);
  return null;
}

function pendingCard(u) {
  const text = h("textarea", { rows: 2, oninput: () => editing.add(u.id) }, u.suggested_fact);
  const kw = h("input", { type: "text", value: u.suggested_keywords.join(", "), oninput: () => editing.add(u.id) });
  const fText = field("Fact", text);
  const done = async (fn, msg) => { await fn(); editing.delete(u.id); toast(msg); route(); };
  return h("article", { class: "card suggestion" },
    h("header", { class: "suggestion-head" },
      h("div", { class: "avatar sm", "aria-hidden": "true" }, initials(u.profile_name)),
      h("div", {},
        h("h2", { class: "suggestion-name" }, h("a", { href: "#/people/" + u.profile_id }, u.profile_name)),
        h("p", { class: "muted small" }, "Suggested " + ago(u.created_at)))),
    fText,
    field("Trigger keywords", kw, { hint: "Comma separated." }),
    h("div", { class: "row-actions end" },
      h("button", { type: "button", class: "btn ghost", onclick: (e) => guard(e.currentTarget, () => done(() =>
        api(`/pending-updates/${u.id}/dismiss`, { method: "POST" }), "Suggestion dismissed")) }, icon("x"), "Dismiss"),
      h("button", { type: "button", class: "btn primary", onclick: (e) => {
        if (!text.value.trim()) { fText.setError("The fact can't be empty."); return text.focus(); }
        guard(e.currentTarget, () => done(() =>
          api(`/pending-updates/${u.id}/approve`, json({
            display_text: text.value, trigger_keywords: parseKeywords(kw.value) })), "Fact approved"));
      } }, icon("check"), "Approve")));
}

// --------------------------------------------------------------- calendar
function daysUntilMonthDay(todayIso, month, day) {
  const [y, m, d] = todayIso.split("-").map(Number);
  const base = Date.UTC(y, m - 1, d);
  let target = Date.UTC(y, month - 1, day);
  if (target < base) target = Date.UTC(y + 1, month - 1, day);
  return Math.round((target - base) / 86400000);
}

function dayBadge(days) {
  if (days === 0) return h("span", { class: "tag accent" }, "Today");
  if (days === 1) return h("span", { class: "tag" }, "Tomorrow");
  return h("span", { class: "tag" }, `In ${days} days`);
}

// A .cal-list showing PAGE_SIZE items at a time with Previous/Next. No controls when everything fits on one page.
const PAGE_SIZE = 5;
function pagedList(items, label, renderItem) {
  const list = h("ul", { class: "cal-list" });
  const pages = Math.ceil(items.length / PAGE_SIZE);
  if (pages <= 1) { list.append(...items.map(renderItem)); return list; }
  const status = h("span", { class: "pager-status", "aria-live": "polite" });
  const prev = h("button", { type: "button", class: "btn pager-btn", "aria-label": `Previous ${label}`, onclick: () => show(page - 1, prev) }, icon("chevronLeft"));
  const next = h("button", { type: "button", class: "btn pager-btn", "aria-label": `Next ${label}`, onclick: () => show(page + 1, next) }, icon("chevronRight"));
  let page = 0;
  function show(p, clicked) {
    page = p;
    const from = p * PAGE_SIZE;
    list.replaceChildren(...items.slice(from, from + PAGE_SIZE).map(renderItem));
    status.textContent = `${from + 1}–${Math.min(from + PAGE_SIZE, items.length)} of ${items.length}`;
    prev.disabled = p === 0;
    next.disabled = p === pages - 1;
    if (clicked && clicked.disabled) (clicked === prev ? next : prev).focus();   // keep focus when we hit an end
  }
  show(0);
  return h("div", { class: "paged" }, list, h("div", { class: "pager" }, prev, status, next));
}

async function renderCalendar() {
  const data = await api("/calendar");
  const todayLabel = formatBirthday(data.today) || data.today;

  const todayBanners = (data.today_notifications || []).map((n) =>
    banner("info", icon("sparkle"), n.title, n.message));

  const birthdays = [...(data.birthdays || [])]
    .map((b) => ({ ...b, days: daysUntilMonthDay(data.today, b.month, b.day) }))
    .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));

  const holidays = [...(data.holidays || [])]
    .map((hol) => ({ ...hol, days: daysUntilMonthDay(data.today, hol.month, hol.day) }))
    .sort((a, b) => a.days - b.days || a.name.localeCompare(b.name));

  const birthdayList = birthdays.length
    ? pagedList(birthdays, "birthdays", (b) =>
        h("li", { class: "cal-item" + (b.days === 0 ? " today" : "") },
          h("div", { class: "cal-date" },
            h("span", { class: "cal-day" }, String(b.day)),
            h("span", { class: "cal-mon" }, MONTHS[b.month - 1] || "")),
          h("div", { class: "cal-body" },
            h("div", { class: "cal-title-row" },
              h("a", { class: "cal-name", href: "#/people/" + b.profile_id }, b.name),
              dayBadge(b.days)),
            h("p", { class: "muted small" }, b.relationship),
            h("p", { class: "cal-msg" }, b.message))))
    : h("p", { class: "empty-line" }, "No birthdays set yet. Open a person's profile in People to add their birthday.");

  const holidayList = pagedList(holidays, "holidays", (hol) =>
    h("li", { class: "cal-item" + (hol.days === 0 ? " today" : "") },
      h("div", { class: "cal-date" },
        h("span", { class: "cal-day" }, String(hol.day)),
        h("span", { class: "cal-mon" }, MONTHS[hol.month - 1] || "")),
      h("div", { class: "cal-body" },
        h("div", { class: "cal-title-row" },
          h("span", { class: "cal-name" }, hol.name),
          dayBadge(hol.days)),
        h("p", { class: "cal-msg" }, hol.message))));

  view.replaceChildren(
    pageHeader("Calendar", `Holidays and family birthdays that trigger call reminders · Today is ${todayLabel}`,
      h("a", { class: "btn", href: "#/people" }, icon("users"), "Manage people")),
    ...todayBanners,
    h("div", { class: "cal-grid" },
      h("section", { class: "card", "aria-labelledby": "cal-bday-h" },
        h("div", { class: "card-head" },
          h("h2", { id: "cal-bday-h" }, "Birthdays"),
          h("span", { class: "count" }, birthdays.length)),
        birthdayList),
      h("section", { class: "card", "aria-labelledby": "cal-hol-h" },
        h("div", { class: "card-head" },
          h("h2", { id: "cal-hol-h" }, "Holidays"),
          h("span", { class: "count" }, holidays.length)),
        holidayList)));
}

function updateBadge(n) {
  const b = document.getElementById("pending-badge");
  b.textContent = n;
  b.hidden = !n;
}

// Keep the nav badge fresh on every page.
setInterval(() => api("/pending-updates").then((d) => updateBadge(d.updates.length)).catch(() => {}), 5000);
api("/pending-updates").then((d) => updateBadge(d.updates.length)).catch(() => {});
route();
