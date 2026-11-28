(() => {
  if (window.__cmeHudMounted) return;
  window.__cmeHudMounted = true;

  const host = document.createElement("div");
  host.id = "cme-liquid-glass-host";
  Object.assign(host.style, {
    position: "fixed",
    inset: "0",
    zIndex: "2147483647",
    pointerEvents: "none",
  });

  function mountHostInActiveLayer() {
    const fsEl = document.fullscreenElement;
    const target =
      fsEl && fsEl.tagName !== "VIDEO" && fsEl.tagName !== "IFRAME"
        ? fsEl
        : document.documentElement;
    if (host.parentElement !== target) {
      target.appendChild(host);
    }
  }

  mountHostInActiveLayer();
  document.addEventListener("fullscreenchange", mountHostInActiveLayer);

  const shadow = host.attachShadow({ mode: "open" });

  const style = document.createElement("style");
  style.textContent = `
    :host {
      all: initial;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", sans-serif;
    }

    *, *::before, *::after {
      box-sizing: border-box;
    }

    .hud-root {
      position: fixed;
      inset: 0;
      pointer-events: none;
      opacity: 0;
      transition: opacity 400ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .hud-root.visible {
      opacity: 1;
    }

    .glass {
      position: relative;
      overflow: hidden;
      background:
        linear-gradient(155deg, rgba(255, 255, 255, 0.18) 0%, rgba(255, 255, 255, 0.04) 45%, rgba(255, 255, 255, 0.08) 100%),
        rgba(15, 18, 24, 0.48);
      backdrop-filter: blur(32px) saturate(190%);
      -webkit-backdrop-filter: blur(32px) saturate(190%);
      border: 1px solid rgba(255, 255, 255, 0.24);
      border-top-color: rgba(255, 255, 255, 0.42);
      box-shadow:
        inset 0 1px 0 rgba(255, 255, 255, 0.38),
        inset 0 -1px 0 rgba(255, 255, 255, 0.08),
        0 24px 56px rgba(0, 0, 0, 0.38),
        0 4px 16px rgba(0, 0, 0, 0.22);
      color: #ffffff;
      text-shadow: 0 1px 2px rgba(0, 0, 0, 0.45);
    }

    /* Subtle Apple specular light sweep on card appearance */
    .glass-sheen::before {
      content: "";
      position: absolute;
      inset: 0;
      background: linear-gradient(
        115deg,
        transparent 20%,
        rgba(255, 255, 255, 0.22) 48%,
        rgba(255, 255, 255, 0.05) 58%,
        transparent 80%
      );
      transform: translateX(-120%);
      animation: cme-sheen 1100ms cubic-bezier(0.22, 1, 0.36, 1) 120ms 1 forwards;
      pointer-events: none;
    }

    /* Top-left date notifications (birthdays & holidays, 10s TTL) */
    .notifications-stack {
      position: fixed;
      top: 24px;
      left: 24px;
      z-index: 5;
      display: flex;
      flex-direction: column;
      gap: 10px;
      max-width: min(440px, 44vw);
      pointer-events: none;
    }

    .notification-card {
      display: flex;
      align-items: flex-start;
      gap: 14px;
      padding: 16px 22px;
      border-radius: 22px;
      animation: cme-pill-in 480ms cubic-bezier(0.16, 1, 0.3, 1) both;
      transition:
        opacity 480ms cubic-bezier(0.22, 1, 0.36, 1),
        transform 480ms cubic-bezier(0.22, 1, 0.36, 1),
        filter 480ms cubic-bezier(0.22, 1, 0.36, 1);
      will-change: transform, opacity, filter;
    }

    .notification-card.leaving {
      opacity: 0;
      transform: translateY(-8px) scale(0.96);
      filter: blur(8px);
    }

    .notification-dot {
      width: 10px;
      height: 10px;
      margin-top: 7px;
      border-radius: 50%;
      flex-shrink: 0;
      background: #fbbf24;
      box-shadow: 0 0 12px rgba(251, 191, 36, 0.85);
      animation: cme-dot-breathe 2.8s ease-in-out infinite;
    }

    .notification-body {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .notification-eyebrow {
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.08em;
      text-transform: uppercase;
      color: #fcd34d;
    }

    .notification-msg {
      font-size: 20px;
      line-height: 1.32;
      font-weight: 600;
      letter-spacing: -0.01em;
      color: #ffffff;
    }

    /* Top-left fallback identity pills */
    .people-stack {
      position: fixed;
      top: 24px;
      left: 24px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      max-width: min(440px, 42vw);
    }

    /* Face-anchored floating group (moves smoothly with head) */
    .face-anchor {
      position: fixed;
      top: 0;
      left: 0;
      transform-origin: top left;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 10px;
      max-width: min(380px, 40vw);
      pointer-events: none;
      will-change: transform, opacity, filter;
      transition:
        opacity 480ms cubic-bezier(0.22, 1, 0.36, 1),
        filter 480ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .face-anchor.leaving {
      opacity: 0;
      filter: blur(8px);
    }

    .face-anchor .fact-card {
      text-align: left;
      padding: 16px 24px;
      border-radius: 22px;
    }

    .face-anchor .fact-text {
      font-size: 19px;
    }

    .person-pill {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 14px 24px 14px 16px;
      border-radius: 999px;
      transition:
        opacity 540ms cubic-bezier(0.16, 1, 0.3, 1),
        transform 540ms cubic-bezier(0.16, 1, 0.3, 1),
        filter 540ms cubic-bezier(0.16, 1, 0.3, 1);
      will-change: transform, opacity, filter;
    }

    .person-pill.pill-hidden {
      opacity: 0;
      transform: translateY(10px) scale(0.9);
      filter: blur(10px);
    }

    .initials {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      flex-shrink: 0;
      display: grid;
      place-items: center;
      font-size: 19px;
      font-weight: 600;
      letter-spacing: 0.02em;
      /* Solid vibrant layer over translucent glass for legibility */
      background: #272d38;
      border: 1px solid rgba(255, 255, 255, 0.34);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.25);
      color: #ffffff;
    }

    .person-meta {
      display: flex;
      flex-direction: column;
      gap: 2px;
      min-width: 0;
    }

    .person-name {
      font-size: 32px;
      line-height: 1.08;
      font-weight: 600;
      letter-spacing: -0.025em;
      font-optical-sizing: auto;
    }

    .person-sub {
      font-size: 15px;
      line-height: 1.35;
      letter-spacing: 0.01em;
      color: rgba(255, 255, 255, 0.88);
    }

    /* Lower-center contextual pop-up cards */
    .facts-stack {
      position: fixed;
      bottom: 12vh;
      left: 50%;
      transform: translateX(-50%);
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 12px;
      max-width: min(520px, 70vw);
      pointer-events: none;
    }

    .fact-card {
      position: relative;
      padding: 20px 30px;
      border-radius: 26px;
      text-align: center;
      pointer-events: auto;
      touch-action: none;
      cursor: grab;
      user-select: none;
      will-change: transform, opacity, filter;
    }

    .fact-card:active {
      cursor: grabbing;
    }

    .fact-dot {
      position: absolute;
      top: 16px;
      right: 18px;
      width: 10px;
      height: 10px;
      border-radius: 50%;
      background: #fbbf24;
      box-shadow: 0 0 12px rgba(251, 191, 36, 0.85);
      animation: cme-dot-breathe 2.8s ease-in-out infinite;
    }

    .fact-text {
      font-size: 22px;
      line-height: 1.35;
      font-weight: 500;
      letter-spacing: -0.005em;
      padding-right: 18px;
    }

    /* Mentioned-person photo & info cards (gently near face, or lower-center fallback) */
    .mentioned-stack {
      position: fixed;
      top: 0;
      left: 0;
      transform-origin: top left;
      display: flex;
      flex-direction: column;
      align-items: flex-start;
      gap: 12px;
      min-width: 280px;
      max-width: min(360px, 34vw);
      pointer-events: none;
      will-change: transform;
    }

    .mentioned-card {
      display: flex;
      flex-direction: column;
      gap: 12px;
      padding: 18px 22px;
      border-radius: 24px;
      width: 100%;
      pointer-events: auto;
      animation: cme-card-bloom 560ms cubic-bezier(0.16, 1, 0.3, 1) both;
      transition:
        opacity 420ms cubic-bezier(0.22, 1, 0.36, 1),
        transform 420ms cubic-bezier(0.22, 1, 0.36, 1),
        filter 420ms cubic-bezier(0.22, 1, 0.36, 1);
      will-change: transform, opacity, filter;
    }

    .mentioned-card.leaving {
      opacity: 0;
      transform: translateY(-14px) scale(0.9);
      filter: blur(12px);
      pointer-events: none;
    }

    .mentioned-title {
      font-size: 28px;
      font-weight: 600;
      line-height: 1.2;
      letter-spacing: -0.02em;
      color: #ffffff;
    }

    .mentioned-card .person-sub {
      font-size: 17px;
    }

    .mentioned-name-orange {
      color: #fb923c;
    }

    .mentioned-header {
      display: flex;
      align-items: center;
      gap: 12px;
    }

    .mentioned-facts {
      margin: 0;
      padding-left: 20px;
      display: flex;
      flex-direction: column;
      gap: 6px;
      font-size: 19px;
      line-height: 1.38;
      color: rgba(255, 255, 255, 0.92);
    }

    .mentioned-photos {
      display: flex;
      gap: 10px;
      flex-wrap: wrap;
    }

    .mentioned-photo {
      width: 86px;
      height: 86px;
      object-fit: cover;
      border-radius: 12px;
      border: 1px solid rgba(255, 255, 255, 0.3);
      box-shadow: 0 8px 22px rgba(0, 0, 0, 0.34);
    }

    /* Bottom-left ASR debug pill */
    .asr-debug-pill {
      position: fixed;
      bottom: 24px;
      left: 24px;
      max-width: min(520px, 55vw);
      padding: 12px 18px;
      border-radius: 18px;
      font-size: 14px;
      line-height: 1.4;
      color: rgba(255, 255, 255, 0.92);
      display: none;
    }

    .asr-debug-pill.open {
      display: block;
    }

    /* Bottom-right controls & telemetry drawer */
    .controls-wrap {
      position: fixed;
      bottom: 24px;
      right: 24px;
      display: flex;
      flex-direction: column;
      align-items: flex-end;
      gap: 12px;
      pointer-events: auto;
    }

    .telemetry-drawer {
      width: 280px;
      padding: 16px 18px;
      border-radius: 22px;
      display: none;
      flex-direction: column;
      gap: 10px;
      transform-origin: bottom right;
      animation: cme-drawer-in 380ms cubic-bezier(0.16, 1, 0.3, 1) both;
    }

    .telemetry-drawer.open {
      display: flex;
    }

    .telemetry-badge {
      align-self: flex-start;
      padding: 4px 10px;
      border-radius: 999px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 0.05em;
      background: rgba(34, 197, 94, 0.22);
      border: 1px solid rgba(74, 222, 128, 0.35);
      color: #86efac;
    }

    .telemetry-row {
      display: flex;
      justify-content: space-between;
      font-size: 13px;
      color: rgba(255, 255, 255, 0.85);
    }

    .telemetry-val {
      font-variant-numeric: tabular-nums;
      font-weight: 600;
      color: #ffffff;
    }

    .control-bar {
      display: flex;
      align-items: center;
      gap: 8px;
      padding: 6px;
      border-radius: 999px;
    }

    .hud-btn {
      appearance: none;
      border: none;
      background: transparent;
      color: rgba(255, 255, 255, 0.88);
      font-family: inherit;
      font-size: 14px;
      font-weight: 500;
      padding: 8px 14px;
      border-radius: 999px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      gap: 8px;
      transition: background 200ms ease, transform 160ms cubic-bezier(0.16, 1, 0.3, 1);
    }

    .hud-btn:hover {
      background: rgba(255, 255, 255, 0.16);
    }

    .hud-btn:active {
      transform: scale(0.96);
      transition: transform 100ms ease-out;
    }

    .hud-icon-btn {
      padding: 8px 10px;
      color: rgba(255, 255, 255, 0.65);
    }

    @keyframes cme-pill-in {
      from {
        opacity: 0;
        transform: translateY(-6px) scale(0.94);
        filter: blur(8px);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
        filter: blur(0);
      }
    }

    @keyframes cme-card-bloom {
      from {
        opacity: 0;
        transform: translateY(16px) scale(0.88);
        filter: blur(10px);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
        filter: blur(0);
      }
    }

    @keyframes cme-card-leave {
      from {
        opacity: 1;
        transform: translateY(0) scale(1);
        filter: blur(0);
      }
      to {
        opacity: 0;
        transform: translateY(8px) scale(0.96);
        filter: blur(6px);
      }
    }

    @keyframes cme-drawer-in {
      from {
        opacity: 0;
        transform: translateY(8px) scale(0.92);
        filter: blur(6px);
      }
      to {
        opacity: 1;
        transform: translateY(0) scale(1);
        filter: blur(0);
      }
    }

    @keyframes cme-sheen {
      to {
        transform: translateX(120%);
      }
    }

    @keyframes cme-dot-breathe {
      0%, 100% {
        opacity: 0.75;
        transform: scale(0.95);
      }
      50% {
        opacity: 1;
        transform: scale(1.12);
      }
    }

    @media (prefers-reduced-motion: reduce) {
      .hud-root, .person-pill, .fact-card, .notification-card, .notification-dot, .telemetry-drawer, .fact-dot, .glass-sheen::before {
        animation: none !important;
        transition: opacity 200ms ease !important;
        filter: none !important;
      }
    }

    @media (prefers-reduced-transparency: reduce) {
      .glass {
        background: rgba(15, 18, 24, 0.92);
        backdrop-filter: none;
        -webkit-backdrop-filter: none;
      }
    }

    @media (prefers-contrast: more) {
      .glass {
        background: rgba(10, 12, 16, 0.96);
        border: 1.5px solid rgba(255, 255, 255, 0.65);
      }
    }
  `;

  const root = document.createElement("div");
  root.className = "hud-root";
  root.setAttribute("aria-live", "polite");

  const notificationsStack = document.createElement("div");
  notificationsStack.className = "notifications-stack";

  const factsStack = document.createElement("div");
  factsStack.className = "facts-stack";

  const mentionedStack = document.createElement("div");
  mentionedStack.className = "mentioned-stack";

  const asrDebugPill = document.createElement("div");
  asrDebugPill.className = "asr-debug-pill glass";
  asrDebugPill.textContent = "ASR Debug: listening…";

  const controlsWrap = document.createElement("div");
  controlsWrap.className = "controls-wrap";

  // Telemetry drawer ("Under the Hood")
  const telemetryDrawer = document.createElement("div");
  telemetryDrawer.className = "telemetry-drawer glass";

  const modeBadge = document.createElement("span");
  modeBadge.className = "telemetry-badge";
  modeBadge.textContent = "100% LOCAL — NO CLOUD";
  telemetryDrawer.appendChild(modeBadge);

  function makeTelemetryRow(labelText) {
    const row = document.createElement("div");
    row.className = "telemetry-row";
    const label = document.createElement("span");
    label.textContent = labelText;
    const val = document.createElement("span");
    val.className = "telemetry-val";
    val.textContent = "—";
    row.append(label, val);
    telemetryDrawer.appendChild(row);
    return val;
  }

  const visionVal = makeTelemetryRow("Vision Latency");
  const asrVal = makeTelemetryRow("ASR Latency");
  const facesVal = makeTelemetryRow("Faces / Self Filtered");
  const wsVal = makeTelemetryRow("Engine Link");

  // Bottom-right control pill
  const controlBar = document.createElement("div");
  controlBar.className = "control-bar glass";

  const gearBtn = document.createElement("button");
  gearBtn.type = "button";
  gearBtn.className = "hud-btn hud-icon-btn";
  gearBtn.setAttribute("aria-label", "Toggle Under the Hood telemetry");
  gearBtn.textContent = "⚙";
  gearBtn.addEventListener("click", () => {
    telemetryDrawer.classList.toggle("open");
  });

  const endCallBtn = document.createElement("button");
  endCallBtn.type = "button";
  endCallBtn.className = "hud-btn";
  endCallBtn.textContent = "End Call";
  endCallBtn.addEventListener("click", () => {
    chrome.runtime.sendMessage({ type: "HUD_END_CALL" }).catch(() => {});
    root.classList.remove("visible");
  });

  controlBar.append(gearBtn, endCallBtn);
  controlsWrap.append(telemetryDrawer, controlBar);
  root.append(notificationsStack, factsStack, mentionedStack, asrDebugPill, controlsWrap);
  shadow.append(style, root);

  const factExpiryTimers = new Map();
  const activePeopleMap = new Map(); // profile_id -> { el, nameEl, subEl, initialsEl, factsEl, ... }
  const seenProfileIds = new Set();  // profile_ids whose 7s intro pill already played this session

  function computeAnchorScale(box) {
    // Map normalized face height ~0.06..0.34 -> scale 0.52..1.0 (1.5x stronger depth scaling, current size is max).
    const t = Math.max(0, Math.min(1, ((box?.h ?? 0.28) - 0.06) / 0.28));
    return 0.52 + t * 0.48;
  }

  function computeAnchorTarget(box, el, scale = 1) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const cardW = (el.offsetWidth || 300) * scale;
    const cardH = (el.offsetHeight || 100) * scale;
    const fx = box.x * vw;
    const fy = box.y * vh;
    const fw = box.w * vw;
    const fh = box.h * vh;
    const gap = Math.round(18 * scale);
    const margin = 16;

    // Prefer right of face; flip to left if it would clip off-screen.
    let tx = fx + fw + gap;
    if (tx + cardW > vw - margin) {
      tx = fx - cardW - gap;
    }
    tx = Math.max(margin, Math.min(vw - cardW - margin, tx));
    let ty = fy + fh * 0.15;
    ty = Math.max(margin, Math.min(vh - cardH - margin, ty));
    return { tx, ty, ts: scale };
  }

  function applyAnchorTransform(entry) {
    entry.el.style.transform =
      `translate3d(${entry.curX.toFixed(1)}px, ${entry.curY.toFixed(1)}px, 0) scale(${entry.curScale.toFixed(4)})`;
  }

  function stepAnchorFollow(entry, now) {
    if (reducedMotion.matches) {
      entry.curX = entry.targetX;
      entry.curY = entry.targetY;
      entry.curScale = entry.targetScale;
      entry.vx = 0;
      entry.vy = 0;
      entry.vScale = 0;
      applyAnchorTransform(entry);
      entry.rafId = null;
      entry.lastStepTime = null;
      return;
    }
    const prev = entry.lastStepTime ?? now;
    const dt = Math.min(0.032, Math.max(0.001, (now - prev) / 1000));
    entry.lastStepTime = now;

    // Critically damped spring (response=0.65s, dampingRatio=1.0) for continuous velocity.
    const response = 0.65;
    const stiffness = Math.pow((2 * Math.PI) / response, 2);
    const damping = 2 * Math.sqrt(stiffness);

    const ax = -stiffness * (entry.curX - entry.targetX) - damping * entry.vx;
    entry.vx += ax * dt;
    entry.curX += entry.vx * dt;

    const ay = -stiffness * (entry.curY - entry.targetY) - damping * entry.vy;
    entry.vy += ay * dt;
    entry.curY += entry.vy * dt;

    const as = -stiffness * (entry.curScale - entry.targetScale) - damping * entry.vScale;
    entry.vScale += as * dt;
    entry.curScale += entry.vScale * dt;

    const settled =
      Math.abs(entry.targetX - entry.curX) < 0.3 &&
      Math.abs(entry.vx) < 0.8 &&
      Math.abs(entry.targetY - entry.curY) < 0.3 &&
      Math.abs(entry.vy) < 0.8 &&
      Math.abs(entry.targetScale - entry.curScale) < 0.001 &&
      Math.abs(entry.vScale) < 0.005;

    if (settled) {
      entry.curX = entry.targetX;
      entry.curY = entry.targetY;
      entry.curScale = entry.targetScale;
      entry.vx = 0;
      entry.vy = 0;
      entry.vScale = 0;
      applyAnchorTransform(entry);
      entry.rafId = null;
      entry.lastStepTime = null;
      return;
    }

    applyAnchorTransform(entry);
    entry.rafId = requestAnimationFrame((t) => stepAnchorFollow(entry, t));
  }

  function schedulePillAutoHide(entry) {
    if (entry.pillTimer) clearTimeout(entry.pillTimer);
    if (entry.pillHideTimer) clearTimeout(entry.pillHideTimer);

    const pill = entry.pillEl;
    pill.style.display = "flex";
    pill.classList.add("pill-hidden");
    pill.classList.remove("glass-sheen");
    // Force layout so the spring/blur entrance animates cleanly every time.
    void pill.offsetWidth;
    pill.classList.add("glass-sheen");
    pill.classList.remove("pill-hidden");

    // Show name & relationship for 7 seconds, then Apple-style blur/scale fade out.
    entry.pillTimer = setTimeout(() => {
      pill.classList.add("pill-hidden");
      entry.pillHideTimer = setTimeout(() => {
        pill.style.display = "none";
      }, 540);
    }, 7000);
  }

  function createPersonEntry(person, forceShowPill = false) {
    const wrap = document.createElement("div");
    wrap.className = "face-anchor";

    const pill = document.createElement("div");
    pill.className = "person-pill glass pill-hidden";

    const initials = document.createElement("div");
    initials.className = "initials";

    const meta = document.createElement("div");
    meta.className = "person-meta";

    const name = document.createElement("div");
    name.className = "person-name";

    const sub = document.createElement("div");
    sub.className = "person-sub";

    const factsEl = document.createElement("div");
    factsEl.style.position = "relative";
    factsEl.style.width = "100%";
    factsEl.style.display = "flex";
    factsEl.style.flexDirection = "column";
    factsEl.style.gap = "10px";

    meta.append(name, sub);
    pill.append(initials, meta);
    wrap.append(pill, factsEl);

    const entry = {
      el: wrap,
      pillEl: pill,
      pillTimer: null,
      pillHideTimer: null,
      nameEl: name,
      subEl: sub,
      initialsEl: initials,
      factsEl,
      factCards: new Map(),
      supersededFactIds: new Set(),
      anchored: true,
      curX: null,
      curY: null,
      curScale: 1,
      vx: 0,
      vy: 0,
      vScale: 0,
      targetX: 0,
      targetY: 0,
      targetScale: 1,
      rafId: null,
      lastStepTime: null,
    };
    if (forceShowPill || !seenProfileIds.has(person.profile_id)) {
      seenProfileIds.add(person.profile_id);
      schedulePillAutoHide(entry);
    } else {
      pill.style.display = "none";
    }
    return entry;
  }

  function renderPeople(people, forceShowPill = false) {
    const list = (people || []).slice(0, 3).filter((p) => Boolean(p.face_box));
    const keepIds = new Set(list.map((p) => p.profile_id));

    for (const [pid, entry] of activePeopleMap.entries()) {
      if (!keepIds.has(pid)) {
        if (entry.rafId) cancelAnimationFrame(entry.rafId);
        if (entry.pillTimer) clearTimeout(entry.pillTimer);
        if (entry.pillHideTimer) clearTimeout(entry.pillHideTimer);
        for (const item of entry.factCards.values()) {
          if (item.supersedeTimer) clearTimeout(item.supersedeTimer);
        }
        entry.factCards.clear();
        entry.supersededFactIds.clear();
        activePeopleMap.delete(pid);
        entry.el.classList.add("leaving");
        setTimeout(() => entry.el.remove(), 420);
      }
    }

    for (const person of list) {
      let entry = activePeopleMap.get(person.profile_id);
      if (!entry) {
        entry = createPersonEntry(person, forceShowPill);
        activePeopleMap.set(person.profile_id, entry);
        root.appendChild(entry.el);
      } else if (forceShowPill) {
        seenProfileIds.add(person.profile_id);
        schedulePillAutoHide(entry);
      }

      const initialsText =
        person.initials || (person.name || "?").slice(0, 2).toUpperCase();
      if (person.avatar_url) {
        if (entry.avatarUrl !== person.avatar_url) {
          entry.avatarUrl = person.avatar_url;
          const img = document.createElement("img");
          img.src = person.avatar_url;
          img.alt = person.name || "";
          img.style.cssText =
            "width:100%;height:100%;object-fit:cover;border-radius:50%;display:block;";
          img.addEventListener("error", () => {
            entry.initialsEl.textContent = initialsText;
          });
          entry.initialsEl.replaceChildren(img);
        }
      } else {
        entry.avatarUrl = null;
        entry.initialsEl.textContent = initialsText;
      }
      entry.nameEl.textContent = person.name || "";
      const parts = [person.relationship];
      if (person.last_spoken_human) {
        parts.push(`Spoken ${person.last_spoken_human}`);
      }
      entry.subEl.textContent = parts.filter(Boolean).join(" · ");

      if (person.face_box) {
        const scale = computeAnchorScale(person.face_box);
        const { tx, ty, ts } = computeAnchorTarget(person.face_box, entry.el, scale);
        if (entry.curX === null) {
          entry.targetX = tx;
          entry.targetY = ty;
          entry.targetScale = ts;
          entry.curX = tx;
          entry.curY = ty;
          entry.curScale = ts;
          applyAnchorTransform(entry);
        } else if (
          Math.hypot(tx - entry.targetX, ty - entry.targetY) > 1 ||
          Math.abs(ts - entry.targetScale) > 0.005
        ) {
          entry.targetX = tx;
          entry.targetY = ty;
          entry.targetScale = ts;
          if (!entry.rafId) {
            entry.lastStepTime = null;
            entry.rafId = requestAnimationFrame((t) => stepAnchorFollow(entry, t));
          }
        }
      }
    }
  }

  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

  // Critically-damped spring (dampingRatio=1.0, response=0.38s) with gesture velocity handoff
  function animateSpring(state, targetY, targetScale, targetOpacity, onDone, opts = {}) {
    if (state.rafId) cancelAnimationFrame(state.rafId);

    if (reducedMotion.matches) {
      state.y = targetY;
      state.scale = targetScale;
      state.opacity = targetOpacity;
      state.el.style.transform = `translate3d(0, ${targetY}px, 0) scale(${targetScale})`;
      state.el.style.opacity = String(targetOpacity);
      state.el.style.filter = "none";
      if (onDone) onDone();
      return;
    }

    const response = opts.response ?? 0.38;
    const maxBlur = opts.maxBlur ?? 8;
    const stiffness = Math.pow((2 * Math.PI) / response, 2);
    const damping = 2 * Math.sqrt(stiffness); // damping ratio 1.0 (critically damped)
    let lastTime = performance.now();

    function step(now) {
      const dt = Math.min((now - lastTime) / 1000, 0.032);
      lastTime = now;

      const ay = -stiffness * (state.y - targetY) - damping * state.vy;
      state.vy += ay * dt;
      state.y += state.vy * dt;

      const as = -stiffness * (state.scale - targetScale) - damping * state.vs;
      state.vs += as * dt;
      state.scale += state.vs * dt;

      const ao = -stiffness * (state.opacity - targetOpacity) - damping * state.vo;
      state.vo += ao * dt;
      state.opacity = Math.max(0, Math.min(1, state.opacity + state.vo * dt));

      const blurPx = Math.max(0, (1 - state.opacity) * maxBlur);
      state.el.style.transform = `translate3d(0, ${state.y.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
      state.el.style.opacity = state.opacity.toFixed(3);
      state.el.style.filter = blurPx > 0.2 ? `blur(${blurPx.toFixed(1)}px)` : "none";

      const settled =
        Math.abs(state.y - targetY) < 0.3 &&
        Math.abs(state.vy) < 1 &&
        Math.abs(state.opacity - targetOpacity) < 0.01;

      if (settled) {
        state.y = targetY;
        state.scale = targetScale;
        state.opacity = targetOpacity;
        state.vy = 0;
        state.vs = 0;
        state.vo = 0;
        state.el.style.transform = `translate3d(0, ${targetY}px, 0) scale(${targetScale})`;
        state.el.style.opacity = String(targetOpacity);
        state.el.style.filter = "none";
        state.rafId = null;
        if (onDone) onDone();
        return;
      }
      state.rafId = requestAnimationFrame(step);
    }

    state.rafId = requestAnimationFrame(step);
  }

  function rubberband(overshoot, dim = 120, c = 0.55) {
    return (overshoot * dim * c) / (dim + c * Math.abs(overshoot));
  }

  function projectVelocity(vPxPerSec, decel = 0.998) {
    return (vPxPerSec / 1000) * decel / (1 - decel);
  }

  function attachInteractiveSpring(card, onDismiss, { delayMs = 0 } = {}) {
    const state = {
      el: card,
      y: 24,
      scale: 0.9,
      opacity: 0,
      vy: 0,
      vs: 0,
      vo: 0,
      rafId: null,
      delayTimer: null,
      dismissed: false,
    };

    card.style.opacity = "0";
    card.style.transform = "translate3d(0, 24px, 0) scale(0.9)";
    card.style.filter = "blur(10px)";

    // Materialize in from slightly below with critically damped spring
    const startEnter = () => {
      state.delayTimer = null;
      if (state.dismissed) return;
      animateSpring(state, 0, 1, 1, null, { response: 0.42, maxBlur: 10 });
    };
    if (delayMs > 0 && !reducedMotion.matches) {
      state.delayTimer = setTimeout(startEnter, delayMs);
    } else {
      startEnter();
    }

    let dragging = false;
    let startY = 0;
    let baseY = 0;
    let history = [];

    card.addEventListener("pointerdown", (e) => {
      if (state.dismissed) return;
      if (state.delayTimer) {
        clearTimeout(state.delayTimer);
        state.delayTimer = null;
      }
      if (state.rafId) {
        cancelAnimationFrame(state.rafId);
        state.rafId = null;
      }
      card.setPointerCapture(e.pointerId);
      dragging = true;
      startY = e.clientY;
      baseY = state.y; // interrupt from live presentation value
      history = [{ y: e.clientY, t: performance.now() }];
    });

    card.addEventListener("pointermove", (e) => {
      if (!dragging) return;
      const now = performance.now();
      const rawDy = baseY + (e.clientY - startY);
      // Rubber-band upward drag; 1:1 tracking downward to dismiss
      state.y = rawDy < 0 ? -rubberband(-rawDy) : rawDy;
      state.opacity = Math.max(0.25, 1 - Math.max(0, state.y) / 180);
      card.style.transform = `translate3d(0, ${state.y.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
      card.style.opacity = state.opacity.toFixed(3);
      card.style.filter = "none";

      history.push({ y: e.clientY, t: now });
      if (history.length > 6) history.shift();
    });

    function finishDrag() {
      if (!dragging) return;
      dragging = false;

      let vy = 0;
      if (history.length >= 2) {
        const first = history[0];
        const last = history[history.length - 1];
        const dt = Math.max(1, last.t - first.t) / 1000;
        vy = (last.y - first.y) / dt;
      }

      const projectedY = state.y + projectVelocity(vy, 0.995);
      if (projectedY > 75) {
        state.dismissed = true;
        state.vy = vy;
        animateSpring(state, 110, 0.94, 0, () => {
          card.remove();
          if (onDismiss) onDismiss();
        });
      } else {
        state.vy = vy;
        animateSpring(state, 0, 1, 1);
      }
    }

    card.addEventListener("pointerup", finishDrag);
    card.addEventListener("pointercancel", finishDrag);

    return {
      nudgeFrom(deltaY) {
        if (state.dismissed || Math.abs(deltaY) < 1) return;
        state.y += deltaY;
        card.style.transform = `translate3d(0, ${state.y.toFixed(2)}px, 0) scale(${state.scale.toFixed(4)})`;
        animateSpring(state, 0, 1, 1, null, { response: 0.75, maxBlur: 0 });
      },
      dismiss({ lift = false } = {}) {
        if (state.dismissed) return;
        state.dismissed = true;
        if (state.delayTimer) {
          clearTimeout(state.delayTimer);
          state.delayTimer = null;
        }
        if (lift && card.isConnected) {
          // Detach in-place so remaining/incoming cards glide smoothly into this slot.
          const top = card.offsetTop;
          const left = card.offsetLeft;
          const width = card.offsetWidth;
          Object.assign(card.style, {
            position: "absolute",
            top: `${top}px`,
            left: `${left}px`,
            width: `${width}px`,
            pointerEvents: "none",
            zIndex: "0",
          });
        }
        animateSpring(
          state,
          lift ? -28 : 16,
          lift ? 0.86 : 0.94,
          0,
          () => {
            card.remove();
            if (onDismiss) onDismiss();
          },
          { response: lift ? 1.4 : 0.38, maxBlur: lift ? 16 : 10 }
        );
      },
    };
  }

  const SUPERSEDE_DELAY_MS = 1500;
  let factArrivalSeq = 0;
  const unanchoredFactCards = new Map(); // fact_id -> { el, controller, textEl, seq, supersedeTimer }
  const unanchoredSupersededFactIds = new Set();

  function dismissCardWithFlip(container, cardMap, fid) {
    const item = cardMap.get(fid);
    if (!item) return;
    if (item.supersedeTimer) {
      clearTimeout(item.supersedeTimer);
      item.supersedeTimer = null;
    }
    cardMap.delete(fid);
    const t = factExpiryTimers.get(fid);
    if (t) clearTimeout(t);
    factExpiryTimers.delete(fid);

    // Measure surviving cards before detaching the outgoing card for a smooth FLIP glide.
    const beforeTops = new Map();
    for (const [otherId, other] of cardMap.entries()) {
      if (other.el.isConnected) {
        beforeTops.set(otherId, other.el.getBoundingClientRect().top);
      }
    }

    item.controller.dismiss({ lift: true });

    for (const [otherId, prevTop] of beforeTops.entries()) {
      const other = cardMap.get(otherId);
      if (!other || !other.el.isConnected) continue;
      const nextTop = other.el.getBoundingClientRect().top;
      const dy = prevTop - nextTop;
      if (Math.abs(dy) > 1) other.controller.nudgeFrom(dy);
    }
  }

  function syncFactList(container, cardMap, supersededIds, facts) {
    const incomingIds = new Set(facts.map((f) => f.fact_id));
    for (const fid of Array.from(supersededIds)) {
      if (!incomingIds.has(fid)) supersededIds.delete(fid);
    }

    const visibleFacts = facts.filter((f) => !supersededIds.has(f.fact_id));
    const keepIds = new Set(visibleFacts.map((f) => f.fact_id));
    let changed = false;

    for (const fid of Array.from(cardMap.keys())) {
      if (!keepIds.has(fid)) {
        changed = true;
        dismissCardWithFlip(container, cardMap, fid);
      }
    }

    for (const fact of visibleFacts) {
      const existing = cardMap.get(fact.fact_id);
      if (existing) {
        if (existing.textEl.textContent !== (fact.display_text || "")) {
          existing.textEl.textContent = fact.display_text || "";
        }
        continue;
      }
      changed = true;
      const item = buildFactCard(fact, {
        onRemove: () => {
          if (cardMap.get(fact.fact_id) === item) cardMap.delete(fact.fact_id);
        },
      });
      item.seq = ++factArrivalSeq;
      item.supersedeTimer = null;
      item.el.style.zIndex = "1";
      cardMap.set(fact.fact_id, item);
      container.appendChild(item.el);
    }

    // When a newer reminder arrives while an older one is visible, let them coexist
    // briefly (~1s) and then gracefully dissolve the older card while the new one glides up.
    if (cardMap.size > 1) {
      const ordered = Array.from(cardMap.entries()).sort((a, b) => a[1].seq - b[1].seq);
      const olderEntries = ordered.slice(0, -1);
      for (const [oldId, oldItem] of olderEntries) {
        if (oldItem.supersedeTimer) continue;
        oldItem.supersedeTimer = setTimeout(() => {
          oldItem.supersedeTimer = null;
          supersededIds.add(oldId);
          dismissCardWithFlip(container, cardMap, oldId);
        }, SUPERSEDE_DELAY_MS);
      }
    }

    return changed;
  }

  function renderFacts(people) {
    const list = (people || []).slice(0, 3);
    const unanchoredFacts = [];

    for (const person of list) {
      const facts = (person.highlighted_facts || []).slice(0, 2);
      const entry = activePeopleMap.get(person.profile_id);
      if (entry && entry.anchored) {
        const changed = syncFactList(entry.factsEl, entry.factCards, entry.supersededFactIds, facts);
        if (changed && person.face_box) {
          const scale = computeAnchorScale(person.face_box);
          const { tx, ty, ts } = computeAnchorTarget(person.face_box, entry.el, scale);
          entry.targetX = tx;
          entry.targetY = ty;
          entry.targetScale = ts;
          if (!entry.rafId) {
            entry.lastStepTime = null;
            entry.rafId = requestAnimationFrame((t) => stepAnchorFollow(entry, t));
          }
        }
      } else {
        for (const fact of facts) unanchoredFacts.push(fact);
      }
    }

    syncFactList(factsStack, unanchoredFactCards, unanchoredSupersededFactIds, unanchoredFacts);
  }

  function buildFactCard(fact, { delayMs = 0, onRemove = null } = {}) {
    const card = document.createElement("div");
    card.className = "fact-card glass glass-sheen";

    const dot = document.createElement("span");
    dot.className = "fact-dot";

    const text = document.createElement("div");
    text.className = "fact-text";
    text.textContent = fact.display_text || "";

    card.append(dot, text);

    const controller = attachInteractiveSpring(
      card,
      () => {
        const t = factExpiryTimers.get(fact.fact_id);
        if (t) clearTimeout(t);
        factExpiryTimers.delete(fact.fact_id);
        if (onRemove) onRemove();
      },
      { delayMs }
    );

    if (typeof fact.expires_in_ms === "number" && fact.expires_in_ms > 0) {
      const existing = factExpiryTimers.get(fact.fact_id);
      if (existing) clearTimeout(existing);
      const timer = setTimeout(() => controller.dismiss({ lift: true }), fact.expires_in_ms);
      factExpiryTimers.set(fact.fact_id, timer);
    }
    return { el: card, controller, textEl: text };
  }

  const activeMentionedMap = new Map(); // profile_id -> { el, timer }
  const mentionedAnchor = { curX: null, curY: null, curScale: 1, targetX: 0, targetY: 0, targetScale: 1, side: "right", rafId: null, lastTime: null };
  let lastKnownFaceBox = null;

  function applyMentionedTransform() {
    mentionedStack.style.transform =
      `translate3d(${mentionedAnchor.curX.toFixed(1)}px, ${mentionedAnchor.curY.toFixed(1)}px, 0) scale(${mentionedAnchor.curScale.toFixed(4)})`;
  }

  function stepMentionedPosition(now) {
    const prev = mentionedAnchor.lastTime ?? now;
    const dt = Math.min(0.05, Math.max(0.001, (now - prev) / 1000));
    mentionedAnchor.lastTime = now;
    const dx = mentionedAnchor.targetX - mentionedAnchor.curX;
    const dy = mentionedAnchor.targetY - mentionedAnchor.curY;
    const ds = mentionedAnchor.targetScale - mentionedAnchor.curScale;
    if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5 && Math.abs(ds) < 0.002) {
      mentionedAnchor.curX = mentionedAnchor.targetX;
      mentionedAnchor.curY = mentionedAnchor.targetY;
      mentionedAnchor.curScale = mentionedAnchor.targetScale;
      applyMentionedTransform();
      mentionedAnchor.rafId = null;
      mentionedAnchor.lastTime = null;
      return;
    }
    // Very slow, subtle drift (~0.45 rad/s) so it stays calm and barely shifts.
    const alpha = 1 - Math.exp(-dt * 0.45);
    mentionedAnchor.curX += dx * alpha;
    mentionedAnchor.curY += dy * alpha;
    mentionedAnchor.curScale += ds * alpha;
    applyMentionedTransform();
    mentionedAnchor.rafId = requestAnimationFrame(stepMentionedPosition);
  }

  function positionMentionedNearFace(activePeople, snapImmediate = false) {
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const liveBox = (activePeople || []).find((p) => p.face_box)?.face_box;
    if (liveBox) lastKnownFaceBox = liveBox;
    const box = liveBox || lastKnownFaceBox;
    const cardW = mentionedStack.offsetWidth || 340;
    const cardH = mentionedStack.offsetHeight || 240;
    const margin = 24;
    const faceGap = 28;

    let tx = vw - cardW - margin;
    let ty = Math.max(margin, vh * 0.18);
    let ts = 1;
    if (box) {
      const fx = box.x * vw;
      const fy = box.y * vh;
      const fw = box.w * vw;
      const faceCenterX = fx + fw / 2;

      // Pick outer left or right edge with hysteresis so the card never crosses through the face.
      if (snapImmediate || mentionedAnchor.curX === null) {
        mentionedAnchor.side = faceCenterX <= vw * 0.5 ? "right" : "left";
      } else if (mentionedAnchor.side === "right" && faceCenterX > vw * 0.58) {
        mentionedAnchor.side = "left";
      } else if (mentionedAnchor.side === "left" && faceCenterX < vw * 0.42) {
        mentionedAnchor.side = "right";
      }

      const useRight = mentionedAnchor.side === "right";
      const zoneStart = useRight ? (fx + fw + faceGap) : margin;
      const zoneEnd = useRight ? (vw - margin) : (fx - faceGap);
      const availW = Math.max(0, zoneEnd - zoneStart);
      ts = Math.max(0.68, Math.min(1, availW / cardW));
      const scaledW = cardW * ts;
      const scaledH = cardH * ts;

      // Center the card in the middle of the larger open space beside the face.
      tx = zoneStart + (availW - scaledW) / 2;
      tx = Math.max(margin, Math.min(vw - scaledW - margin, tx));
      ty = Math.max(margin, Math.min(vh - scaledH - margin, fy - scaledH * 0.08));
    }

    if (snapImmediate || mentionedAnchor.curX === null) {
      if (mentionedAnchor.rafId) {
        cancelAnimationFrame(mentionedAnchor.rafId);
        mentionedAnchor.rafId = null;
      }
      mentionedAnchor.curX = tx;
      mentionedAnchor.curY = ty;
      mentionedAnchor.curScale = ts;
      mentionedAnchor.targetX = tx;
      mentionedAnchor.targetY = ty;
      mentionedAnchor.targetScale = ts;
      applyMentionedTransform();
    } else if (
      Math.hypot(tx - mentionedAnchor.targetX, ty - mentionedAnchor.targetY) > 40 ||
      Math.abs(ts - mentionedAnchor.targetScale) > 0.05
    ) {
      mentionedAnchor.targetX = tx;
      mentionedAnchor.targetY = ty;
      mentionedAnchor.targetScale = ts;
      if (!mentionedAnchor.rafId) {
        mentionedAnchor.lastTime = null;
        mentionedAnchor.rafId = requestAnimationFrame(stepMentionedPosition);
      }
    }
  }

  function renderMentioned(mentionedPeople, activePeople) {
    const liveBox = (activePeople || []).find((p) => p.face_box)?.face_box;
    if (liveBox) lastKnownFaceBox = liveBox;
    const wasEmpty = activeMentionedMap.size === 0;
    const list = (mentionedPeople || []).slice(0, 2);
    const keepIds = new Set(list.map((m) => m.profile_id));

    function dismissMentioned(pid) {
      const entry = activeMentionedMap.get(pid);
      if (!entry) return;
      if (entry.timer) clearTimeout(entry.timer);
      activeMentionedMap.delete(pid);
      entry.el.classList.add("leaving");
      setTimeout(() => {
        entry.el.remove();
        if (activeMentionedMap.size === 0) mentionedAnchor.curX = null;
      }, 420);
    }

    for (const [pid] of activeMentionedMap.entries()) {
      if (!keepIds.has(pid)) dismissMentioned(pid);
    }

    for (const person of list) {
      let entry = activeMentionedMap.get(person.profile_id);
      if (!entry) {
        const card = document.createElement("div");
        card.className = "mentioned-card glass glass-sheen";

        const title = document.createElement("div");
        title.className = "mentioned-title";
        const nameSpan = document.createElement("span");
        nameSpan.className = "mentioned-name-orange";
        nameSpan.textContent = person.name || "";
        title.append("Do you remember ", nameSpan, "?");

        const sub = document.createElement("div");
        sub.className = "person-sub";
        sub.textContent = [person.relationship, person.last_spoken_human ? `Spoken ${person.last_spoken_human}` : null]
          .filter(Boolean)
          .join(" · ");
        card.append(title, sub);

        const facts = (person.facts || []).slice(0, 3);
        if (facts.length > 0) {
          const ul = document.createElement("ul");
          ul.className = "mentioned-facts";
          for (const f of facts) {
            const li = document.createElement("li");
            li.textContent = f;
            ul.appendChild(li);
          }
          card.appendChild(ul);
        }

        const photos = (person.photo_urls || []).slice(0, 6);
        if (photos.length > 0) {
          const gallery = document.createElement("div");
          gallery.className = "mentioned-photos";
          for (const url of photos) {
            const img = document.createElement("img");
            img.className = "mentioned-photo";
            img.src = url;
            img.alt = person.name || "";
            gallery.appendChild(img);
          }
          card.appendChild(gallery);
        }

        mentionedStack.appendChild(card);
        entry = { el: card, timer: null };
        activeMentionedMap.set(person.profile_id, entry);
      }
      if (entry.timer) clearTimeout(entry.timer);
      const ttl = typeof person.expires_in_ms === "number" && person.expires_in_ms > 0 ? person.expires_in_ms : 7000;
      entry.timer = setTimeout(() => dismissMentioned(person.profile_id), ttl);
    }

    if (list.length > 0) {
      positionMentionedNearFace(activePeople, wasEmpty);
    } else if (activeMentionedMap.size === 0) {
      mentionedAnchor.curX = null;
    }
  }

  const activeNotifications = new Map(); // id -> { el, timer, removeTimer }
  const shownNotificationIds = new Set(); // notification ids already shown this session

  function clearNotifications() {
    for (const entry of activeNotifications.values()) {
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.removeTimer) clearTimeout(entry.removeTimer);
      entry.el.remove();
    }
    activeNotifications.clear();
  }

  function dismissNotification(id) {
    const entry = activeNotifications.get(id);
    if (!entry) return;
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.removeTimer) clearTimeout(entry.removeTimer);
    activeNotifications.delete(id);
    entry.el.classList.add("leaving");
    entry.removeTimer = setTimeout(() => entry.el.remove(), 480);
  }

  function renderNotifications(notifications, { force = false } = {}) {
    const list = (notifications || []).slice(0, 5);
    for (const n of list) {
      const id = n.id || `${n.kind || "notice"}:${n.message || ""}`;
      const ttl = typeof n.expires_in_ms === "number" ? Math.min(10000, n.expires_in_ms) : 10000;
      if (ttl <= 0) continue;
      if (!force && shownNotificationIds.has(id)) continue;
      if (activeNotifications.has(id)) {
        const old = activeNotifications.get(id);
        if (old.timer) clearTimeout(old.timer);
        if (old.removeTimer) clearTimeout(old.removeTimer);
        old.el.remove();
        activeNotifications.delete(id);
      }
      shownNotificationIds.add(id);

      const card = document.createElement("div");
      card.className = "notification-card glass glass-sheen";

      const dot = document.createElement("span");
      dot.className = "notification-dot";

      const body = document.createElement("div");
      body.className = "notification-body";

      const eyebrow = document.createElement("div");
      eyebrow.className = "notification-eyebrow";
      eyebrow.textContent = n.kind === "holiday" ? "Holiday" : "Birthday";

      const msg = document.createElement("div");
      msg.className = "notification-msg";
      msg.textContent = n.message || n.title || "";

      body.append(eyebrow, msg);
      card.append(dot, body);
      notificationsStack.appendChild(card);

      const timer = setTimeout(() => dismissNotification(id), ttl);
      activeNotifications.set(id, { el: card, timer, removeTimer: null });
    }
  }

  function updateTelemetry(telemetry, wsState) {
    if (telemetry) {
      if (telemetry.processing_mode) modeBadge.textContent = telemetry.processing_mode;
      visionVal.textContent =
        typeof telemetry.vision_latency_ms === "number" ? `${telemetry.vision_latency_ms} ms` : "—";
      asrVal.textContent =
        typeof telemetry.asr_latency_ms === "number" ? `${telemetry.asr_latency_ms} ms` : "—";
      const faces = typeof telemetry.faces_detected === "number" ? telemetry.faces_detected : "—";
      const self = telemetry.self_filtered ? "Yes" : "No";
      facesVal.textContent = `${faces} / ${self}`;
      if (telemetry.asr_text) {
        asrDebugPill.textContent = `ASR: "${telemetry.asr_text}"`;
      }
    }
    if (wsState) {
      wsVal.textContent = wsState;
    }
  }

  // Some call apps keep the tab open after the call ("You left the meeting" in Meet), so capture never stops.
  // While a session is live, poll the page's visible text for a post-call screen and tell the side panel once.
  // Phrased with "you"/"Sie" on purpose: "Lukas left the meeting" toasts must not match.
  const CALL_ENDED_PHRASES = [
    "you left the meeting",
    "you've left the meeting",
    "you have left the meeting",
    "you were removed from the meeting",
    "you've been removed from the meeting",
    "the meeting has ended",
    "this meeting has been ended by host",
    "sie haben die besprechung verlassen",
    "sie haben das meeting verlassen",
    "sie haben den anruf verlassen",
    "die besprechung wurde beendet",
  ];
  const CALL_END_POLL_MS = 2000;
  let callEndTimer = null;

  function checkCallEnded() {
    const text = (document.body?.innerText || "").toLowerCase();
    if (CALL_ENDED_PHRASES.some((phrase) => text.includes(phrase))) {
      stopCallEndWatch();
      chrome.runtime.sendMessage({ type: "HUD_CALL_LEFT" }).catch(() => {});
    }
  }

  function startCallEndWatch() {
    if (!callEndTimer) callEndTimer = setInterval(checkCallEnded, CALL_END_POLL_MS);
  }

  function stopCallEndWatch() {
    clearInterval(callEndTimer);
    callEndTimer = null;
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message?.type) return;

    if (message.type === "HUD_SHOW") {
      startCallEndWatch();
      seenProfileIds.clear();
      shownNotificationIds.clear();
      clearNotifications();
      root.classList.add("visible");
      updateTelemetry(null, message.wsState || "Connecting...");
    } else if (message.type === "HUD_RESET_SESSION") {
      seenProfileIds.clear();
      shownNotificationIds.clear();
      clearNotifications();
      root.classList.add("visible");
      for (const [pid, entry] of activePeopleMap.entries()) {
        seenProfileIds.add(pid);
        schedulePillAutoHide(entry);
      }
    } else if (message.type === "HUD_SHOW_NOTIFICATION") {
      root.classList.add("visible");
      renderNotifications(message.notifications, { force: true });
    } else if (message.type === "HUD_SHOW_PROFILES") {
      root.classList.add("visible");
      for (const [pid, entry] of activePeopleMap.entries()) {
        seenProfileIds.add(pid);
        schedulePillAutoHide(entry);
      }
    } else if (message.type === "HUD_SET_ASR_DEBUG") {
      root.classList.add("visible");
      asrDebugPill.classList.toggle("open", Boolean(message.enabled));
    } else if (message.type === "HUD_HIDE") {
      stopCallEndWatch();
      seenProfileIds.clear();
      shownNotificationIds.clear();
      clearNotifications();
      root.classList.remove("visible");
      renderPeople([]);
      renderFacts([]);
      renderMentioned([]);
    } else if (message.type === "HUD_UPDATE") {
      root.classList.add("visible");
      const data = message.payload;
      if (data?.type === "context_update") {
        renderPeople(data.active_people, Boolean(message.forceShowPill));
        renderFacts(data.active_people);
        renderMentioned(data.mentioned_people, data.active_people);
        renderNotifications(data.notifications);
        updateTelemetry(data.telemetry, message.wsState);
      } else {
        updateTelemetry(null, message.wsState);
      }
    }
  });
})();
