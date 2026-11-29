"use strict";
// The small DOM/format helpers graph.js needs, copied from dashboard/app.js (T-57).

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
  calendar: '<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
  clock: '<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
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

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function formatBirthday(raw) {
  if (!raw) return null;
  const parts = raw.split("-").map(Number);
  if (parts.length === 3) return `${parts[2]} ${MONTHS[parts[1] - 1] || ""} ${parts[0]}`.trim();
  if (parts.length === 2) return `${parts[1]} ${MONTHS[parts[0] - 1] || ""}`.trim();
  return raw;
}
const initials = (name) => name.trim().split(/\s+/).map((p) => p[0]).join("").slice(0, 2).toUpperCase();
const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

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
