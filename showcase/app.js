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

  // team: round photo, then name, role and LinkedIn link underneath
  const IN_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.45 20.45h-3.56v-5.57c0-1.33-.02-3.04-1.85-3.04-1.85 0-2.13 1.45-2.13 2.94v5.67H9.35V9h3.41v1.56h.05c.48-.9 1.64-1.85 3.37-1.85 3.6 0 4.27 2.37 4.27 5.46v6.28zM5.34 7.43a2.06 2.06 0 1 1 0-4.13 2.06 2.06 0 0 1 0 4.13zM7.12 20.45H3.56V9h3.56v11.45zM22.22 0H1.77C.79 0 0 .77 0 1.73v20.54C0 23.23.79 24 1.77 24h20.45c.98 0 1.78-.77 1.78-1.73V1.73C24 .77 23.2 0 22.22 0z"/></svg>';
  const linkedin = (m) => /^https:\/\/([a-z]+\.)?linkedin\.com\//.test(m.linkedin || "")
    ? `<a class="member-link" href="${esc(m.linkedin)}" target="_blank" rel="noopener" aria-label="${esc(m.name)} on LinkedIn">${IN_ICON}LinkedIn</a>` : "";
  $('[data-render="team"]').innerHTML = S.team
    .map((m) => `<figure class="member"><div class="member-photo">${m.photo ? `<img src="${esc(m.photo)}" alt="Photo of ${esc(m.name)}" />` : esc(m.name[0])}</div>` +
      `<figcaption><div class="member-name">${esc(m.name)}</div>${m.role ? `<div class="member-role">${esc(m.role)}</div>` : ""}${linkedin(m)}</figcaption></figure>`)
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
