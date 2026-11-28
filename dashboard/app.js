"use strict";
const view = document.getElementById("view");
const toastEl = document.getElementById("toast");
let pollTimer = null;
let toastTimer = null;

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

function toast(msg, isErr) {
  toastEl.textContent = msg;
  toastEl.className = isErr ? "err" : "";
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 4000);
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
const parseKeywords = (s) => s.split(",").map((w) => w.trim()).filter(Boolean);
const initials = (name) => name.split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();

function avatar(p) {
  return p.photos.length
    ? h("img", { class: "avatar", src: p.photos[0].url, alt: p.name })
    : h("div", { class: "avatar" }, initials(p.name));
}

async function guard(btn, fn) {
  btn.disabled = true;
  try { await fn(); } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
}

// ----------------------------------------------------------------- camera
let cameraStream = null;
function stopCamera() {
  if (cameraStream) cameraStream.getTracks().forEach((t) => t.stop());
  cameraStream = null;
}

// "Take photo" button: asks for camera access, shows a live preview, and hands a JPEG File to onCapture.
// getUserMedia only works on https or http://localhost, which is how the backend serves this page.
function cameraWidget(onCapture) {
  const box = h("div", { class: "camera" });
  const open = h("button", { type: "button", onclick: () => start() }, "Take photo");
  box.append(open);

  async function start() {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia)
      return toast("Camera not available. Open this page via http://localhost:8000/caregiver", true);
    stopCamera();
    try {
      cameraStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" }, audio: false });
    } catch (e) {
      return toast(e.name === "NotAllowedError" ? "Camera permission was denied" : "Could not open camera: " + e.message, true);
    }
    const video = h("video", { autoplay: true, playsinline: true, muted: true });
    video.srcObject = cameraStream;
    const close = () => { stopCamera(); box.replaceChildren(open); };
    const snap = h("button", { type: "button", class: "primary", onclick: () => {
      if (!video.videoWidth) return toast("Camera is still starting, try again", true);
      const canvas = document.createElement("canvas");
      canvas.width = video.videoWidth; canvas.height = video.videoHeight;
      canvas.getContext("2d").drawImage(video, 0, 0);
      canvas.toBlob((blob) => {
        if (!blob) return toast("Could not capture photo", true);
        onCapture(new File([blob], `camera-${Date.now()}.jpg`, { type: "image/jpeg" }));
        close();
      }, "image/jpeg", 0.92);
    } }, "Capture");
    box.replaceChildren(video, h("div", { class: "actions" }, snap, h("button", { type: "button", onclick: close }, "Cancel")));
  }
  return box;
}

// ----------------------------------------------------------------- router
const routes = { people: renderPeople, add: renderAdd, pending: renderPending };

function route() {
  clearInterval(pollTimer);
  stopCamera();
  editing.clear();
  const [, name = "people", arg] = location.hash.split("/");
  document.querySelectorAll(".nav a").forEach((a) =>
    a.classList.toggle("active", a.dataset.route === name));
  view.replaceChildren();
  (routes[name] || renderPeople)(arg).catch((e) => view.replaceChildren(h("p", { class: "empty" }, "Error: " + e.message)));
}
addEventListener("hashchange", route);

// ----------------------------------------------------------------- people
async function renderPeople(profileId) {
  if (profileId) return renderProfile(profileId);
  const profiles = await api("/profiles");
  view.replaceChildren(
    h("h2", {}, "People"),
    profiles.length
      ? h("div", { class: "grid" }, profiles.map((p) =>
          h("div", { class: "card click", onclick: () => (location.hash = "#/people/" + p.id) },
            h("div", { class: "row" }, avatar(p),
              h("div", {}, h("strong", {}, p.name), h("div", { class: "muted" }, p.relationship),
                p.is_self ? h("span", { class: "tag self" }, "SELF") : null)),
            h("div", { class: "muted", style: "margin-top:10px" },
              `${p.facts.length} facts · ${p.photos.length} photos · ${p.embedding_count} face embeddings`))))
      : h("p", { class: "empty" }, "Nobody enrolled yet. Use “Add person”."));
}

async function renderProfile(id) {
  const p = (await api("/profiles")).find((x) => x.id === id);
  if (!p) { location.hash = "#/people"; return; }
  const reload = () => renderProfile(id);

  const photoInput = h("input", { type: "file", accept: "image/*" });
  const caption = h("input", { type: "text", placeholder: "Caption (optional)" });
  let shot = null;   // photo taken with the camera; wins over the file input
  const shotPreview = h("div", { class: "photos" });
  const camera = cameraWidget((f) => {
    shot = f;
    shotPreview.replaceChildren(h("figure", {}, h("img", { src: URL.createObjectURL(f), alt: "Captured photo" })));
  });
  const addPhoto = h("button", { onclick: (e) => guard(e.target, async () => {
    const file = shot || photoInput.files[0];
    if (!file) throw new Error("Take or choose a photo first");
    const fd = new FormData();
    fd.append("photo", file);
    if (caption.value) fd.append("caption", caption.value);
    await api(`/profiles/${id}/photos`, { method: "POST", body: fd });
    toast("Photo added"); await reload();
  }) }, "Upload photo");

  const text = h("input", { type: "text", placeholder: "e.g. Max is Lukas's Golden Retriever" });
  const kw = h("input", { type: "text", placeholder: "Trigger keywords, comma separated: max, dog" });
  const cat = h("input", { type: "text", value: "general" });
  const addFact = h("button", { class: "primary", onclick: (e) => guard(e.target, async () => {
    await api(`/profiles/${id}/facts`, json({
      display_text: text.value, trigger_keywords: parseKeywords(kw.value), category: cat.value || "general" }));
    toast("Fact added"); await reload();
  }) }, "Add fact");

  view.replaceChildren(
    h("button", { class: "back", onclick: () => (location.hash = "#/people") }, "← All people"),
    h("div", { class: "row" }, avatar(p),
      h("div", {}, h("h2", { style: "margin:0" }, p.name), h("div", { class: "muted" }, p.relationship),
        p.is_self ? h("span", { class: "tag self" }, "SELF") : null)),
    p.conversation_starters.length
      ? h("p", { class: "muted" }, "Starters: " + p.conversation_starters.join(" · ")) : null,

    h("h3", {}, "Photos"),
    h("div", { class: "photos" }, p.photos.map((ph) =>
      h("figure", {}, h("img", { src: ph.url, alt: ph.caption || "" }),
        h("button", { class: "danger", title: "Delete photo", onclick: (e) => guard(e.target, async () => {
          await api("/photos/" + ph.id, { method: "DELETE" }); await reload();
        }) }, "×")))),
    p.photos.length ? null : h("p", { class: "muted" }, "No display photos yet."),
    h("div", { class: "card" }, camera, shotPreview, photoInput, caption, h("div", { class: "actions" }, addPhoto)),

    h("h3", {}, "Facts"),
    h("div", { class: "card" },
      p.facts.length ? p.facts.map((f) => h("div", { class: "fact" },
        h("div", {}, h("div", {}, f.display_text),
          h("div", {}, f.trigger_keywords.map((k) => h("span", { class: "tag" }, k)),
            h("span", { class: "muted" }, `${f.category} · ${f.source === "post_call" ? "from call" : "caregiver"}`))),
        h("button", { class: "danger", onclick: (e) => guard(e.target, async () => {
          await api("/facts/" + f.id, { method: "DELETE" }); await reload();
        }) }, "Delete"))) : h("p", { class: "muted" }, "No facts yet."),
      h("label", {}, "New fact"), text,
      h("label", {}, "Trigger keywords"), kw,
      h("label", {}, "Category"), cat,
      h("div", { class: "actions" }, addFact)),

    h("div", { class: "actions", style: "margin-top:24px" },
      h("button", { class: "danger", onclick: (e) => guard(e.target, async () => {
        if (!confirm(`Delete ${p.name} with all facts and photos?`)) return;
        await api("/profiles/" + id, { method: "DELETE" });
        toast("Profile deleted"); location.hash = "#/people";
      }) }, "Delete person")));
}

// -------------------------------------------------------------------- add
async function renderAdd() {
  const name = h("input", { type: "text", required: true });
  const rel = h("input", { type: "text", required: true, placeholder: "e.g. Your Grandson" });
  const isSelf = h("input", { type: "checkbox" });
  const starters = h("textarea", { placeholder: "One conversation starter per line (optional)" });
  const files = h("input", { type: "file", accept: "image/*", multiple: true });
  const submit = h("button", { class: "primary", type: "submit" }, "Enroll");
  const result = h("div");

  let shots = [];   // photos taken with the camera; combined with the file input on submit
  const shotList = h("div", { class: "photos" });
  const drawShots = () => shotList.replaceChildren(...shots.map((f, i) =>
    h("figure", {}, h("img", { src: URL.createObjectURL(f), alt: "Captured photo" }),
      h("button", { type: "button", class: "danger", title: "Remove photo", onclick: () => { shots.splice(i, 1); drawShots(); } }, "×"))));
  const camera = cameraWidget((f) => {
    if (shots.length + files.files.length >= 3) return toast("Maximum 3 photos", true);
    shots.push(f); drawShots();
  });

  const form = h("form", { class: "card", onsubmit: (e) => {
    e.preventDefault();
    const all = [...shots, ...files.files];
    if (all.length < 1 || all.length > 3) return toast("Take or choose 1 to 3 photos", true);
    guard(submit, async () => {
      const fd = new FormData();
      fd.append("name", name.value);
      fd.append("relationship", rel.value);
      fd.append("is_self", isSelf.checked);
      fd.append("conversation_starters", JSON.stringify(starters.value.split("\n").map((s) => s.trim()).filter(Boolean)));
      for (const f of all) fd.append("photos", f);
      const p = await api("/profiles", { method: "POST", body: fd });
      result.replaceChildren(h("div", { class: "status" },
        `Saved ${p.embedding_count} face embedding(s) for ${p.name}. The uploaded photos were discarded. `,
        h("a", { href: "#/people/" + p.id }, "Open profile")));
      form.reset();
      shots = []; drawShots();
    });
  } },
    h("label", {}, "Name"), name,
    h("label", {}, "Relationship"), rel,
    h("label", {}, isSelf, " This is the patient (SELF profile)"),
    h("label", {}, "Conversation starters"), starters,
    h("label", {}, "Face photos (1–3, clear and front-facing)"), camera, shotList,
    h("div", { class: "muted" }, "or upload from disk:"), files,
    h("p", { class: "muted" }, "Only face embeddings are kept. The photos themselves are never stored."),
    h("div", { class: "actions" }, submit));
  view.replaceChildren(h("h2", {}, "Add person"), form, result);
}

// ---------------------------------------------------------------- pending
let editing = new Set(); // update ids being edited; protects drafts from the poll refresh

async function renderPending() {
  const box = h("div");
  view.replaceChildren(h("h2", {}, "Pending updates"), box);
  const refresh = async () => {
    if (editing.size) return;
    const data = await api("/pending-updates");
    updateBadge(data.updates.length);
    box.replaceChildren(
      data.status && data.status !== "idle"
        ? h("div", { class: "status" + (data.error ? " error" : "") },
            data.error ? "Extraction failed: " + data.error : "Call extraction: " + data.status)
        : null,
      data.updates.length
        ? data.updates.map(pendingCard)
        : h("p", { class: "empty" }, "Nothing to review."));
  };
  await refresh();
  pollTimer = setInterval(() => refresh().catch(() => {}), 3000);
}

function pendingCard(u) {
  const text = h("textarea", { oninput: () => editing.add(u.id) }, u.suggested_fact);
  const kw = h("input", { type: "text", value: u.suggested_keywords.join(", "), oninput: () => editing.add(u.id) });
  const done = async (fn) => { await fn(); editing.delete(u.id); toast("Done"); route(); };
  return h("div", { class: "card", style: "margin-bottom:12px" },
    h("strong", {}, u.profile_name), h("span", { class: "muted" }, " · " + u.created_at),
    h("label", {}, "Fact"), text,
    h("label", {}, "Trigger keywords"), kw,
    h("div", { class: "actions" },
      h("button", { class: "primary", onclick: (e) => guard(e.target, () => done(() =>
        api(`/pending-updates/${u.id}/approve`, json({
          display_text: text.value, trigger_keywords: parseKeywords(kw.value) })))) }, "Approve"),
      h("button", { onclick: (e) => guard(e.target, () => done(() =>
        api(`/pending-updates/${u.id}/dismiss`, { method: "POST" }))) }, "Dismiss")));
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
