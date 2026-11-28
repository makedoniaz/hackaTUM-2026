/* Renders content.js into the page and drives the interactions. No dependencies. */
(function () {
  "use strict";
  const S = window.SITE;
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => Array.from(el.querySelectorAll(sel));
  const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const get = (path) => path.split(".").reduce((o, k) => (o ? o[k] : undefined), S);
  document.documentElement.classList.add("js");

  // text bindings
  $$("[data-bind]").forEach((el) => (el.textContent = get(el.dataset.bind) ?? ""));

  // organisation logo carousel: the list twice, so translateX(-50%) loops seamlessly
  const logo = (o, hidden) =>
    `<a href="${esc(o.url)}" target="_blank" rel="noopener" title="${esc(o.name)}"${hidden ? ' aria-hidden="true" tabindex="-1"' : ""}>` +
    `<img src="${esc(o.logo)}" alt="${hidden ? "" : esc(o.name)}" style="height:${+o.h || 56}px" /></a>`;
  $('[data-render="orgs"]').innerHTML =
    `<div class="marquee-track">${S.orgs.map((o) => logo(o, false)).join("")}${S.orgs.map((o) => logo(o, true)).join("")}</div>`;

  // team: round photo with the role written around it (SVG textPath stretched to the full ring)
  const R = 132, RING = (2 * Math.PI * R).toFixed(1);
  const ring = (i, text) =>
    `<svg class="member-ring" viewBox="0 0 320 320" aria-hidden="true"><defs><path id="ring-${i}" d="M160,160 m-${R},0 a${R},${R} 0 1,1 ${2 * R},0 a${R},${R} 0 1,1 -${2 * R},0" /></defs>` +
    `<text><textPath href="#ring-${i}" textLength="${RING}" lengthAdjust="spacing">${esc(text)}</textPath></text></svg>`;
  $('[data-render="team"]').innerHTML = S.team
    .map((m, i) => `<figure class="member"><div class="member-badge">${m.role ? ring(i, `${m.role} · `.toUpperCase()) : ""}` +
      `<div class="member-photo">${m.photo ? `<img src="${esc(m.photo)}" alt="Photo of ${esc(m.name)}" />` : esc(m.name[0])}</div></div>` +
      `<figcaption><div class="member-name">${esc(m.name)}</div>${m.role ? `<div class="sr-only">${esc(m.role)}</div>` : ""}</figcaption></figure>`)
    .join("");

  // modal: the enlarged screenshot
  const shotModal = $("[data-shot-modal]");
  const open = (m) => { m.hidden = false; $("[data-close]", m).focus(); };
  const closeAll = () => { shotModal.hidden = true; };
  $("[data-open-shot]").addEventListener("click", () => open(shotModal));
  $$("[data-close]").forEach((b) => b.addEventListener("click", closeAll));
  $$(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m || e.target.classList.contains("modal-inner")) closeAll(); }));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
  });

  // reveal on scroll
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
  }), { threshold: 0.12 });
  $$(".reveal").forEach((el) => io.observe(el));
})();
