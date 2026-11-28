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

  // team
  $('[data-render="team"]').innerHTML = S.team
    .map((m) => `<div class="member"><div class="member-photo">${m.photo ? `<img src="${esc(m.photo)}" alt="" />` : esc(m.name[0])}</div>` +
      `<div><div class="member-name">${esc(m.name)}</div>${m.role ? `<div class="member-role">${esc(m.role)}</div>` : ""}</div></div>`)
    .join("");

  // QR: the page's own address once hosted, otherwise the configured fallback
  const isWeb = /^https?:$/.test(location.protocol);
  const qrUrl = S.qrUrl || (isWeb ? location.href.split("#")[0] : S.project.repo);
  try {
    const svg = QR.toSVG(qrUrl, { quiet: 2 });
    $$("[data-qr]").forEach((el) => (el.innerHTML = svg));
  } catch {
    $$("[data-qr]").forEach((el) => (el.textContent = "Link too long for QR"));
  }

  // modals: full-screen QR and the enlarged screenshot
  const qrModal = $("[data-qr-modal]"), shotModal = $("[data-shot-modal]");
  const open = (m) => { m.hidden = false; $("[data-close]", m).focus(); };
  const closeAll = () => { qrModal.hidden = true; shotModal.hidden = true; };
  $$("[data-open-qr]").forEach((b) => b.addEventListener("click", () => open(qrModal)));
  $("[data-open-shot]").addEventListener("click", () => open(shotModal));
  $$("[data-close]").forEach((b) => b.addEventListener("click", closeAll));
  $$(".modal").forEach((m) => m.addEventListener("click", (e) => { if (e.target === m || e.target.classList.contains("modal-inner")) closeAll(); }));
  addEventListener("keydown", (e) => {
    if (e.key === "Escape") closeAll();
    if (e.key.toLowerCase() === "q" && !e.metaKey && !e.ctrlKey) qrModal.hidden ? open(qrModal) : closeAll();
  });
  if (location.hash === "#qr") open(qrModal);

  // reveal on scroll
  const io = new IntersectionObserver((entries) => entries.forEach((en) => {
    if (en.isIntersecting) { en.target.classList.add("in"); io.unobserve(en.target); }
  }), { threshold: 0.12 });
  $$(".reveal").forEach((el) => io.observe(el));
})();
