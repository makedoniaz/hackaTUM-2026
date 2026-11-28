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
      font-family: -apple-system, BlinkMacSystemFont, "SF Pro Display", "Segoe UI", Roboto, sans-serif;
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

    /* Top-left identity pills */
    .people-stack {
      position: fixed;
      top: 24px;
      left: 24px;
      display: flex;
      flex-direction: column;
      gap: 12px;
      max-width: min(440px, 42vw);
    }

    .person-pill {
      display: flex;
      align-items: center;
      gap: 16px;
      padding: 14px 24px 14px 16px;
      border-radius: 999px;
      animation: cme-pill-in 580ms cubic-bezier(0.16, 1, 0.3, 1) both;
      will-change: transform, opacity, filter;
    }

    .initials {
      width: 52px;
      height: 52px;
      border-radius: 50%;
      flex-shrink: 0;
      display: grid;
      place-items: center;
      font-size: 20px;
      font-weight: 600;
      letter-spacing: 0.02em;
      background: linear-gradient(145deg, rgba(255, 255, 255, 0.24), rgba(255, 255, 255, 0.08));
      border: 1px solid rgba(255, 255, 255, 0.32);
      box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.35);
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
      line-height: 1.1;
      font-weight: 600;
      letter-spacing: -0.02em;
    }

    .person-sub {
      font-size: 16px;
      line-height: 1.3;
      color: rgba(255, 255, 255, 0.86);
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
    }

    .fact-card {
      position: relative;
      padding: 20px 30px;
      border-radius: 26px;
      text-align: center;
      animation: cme-card-bloom 620ms cubic-bezier(0.16, 1, 0.3, 1) both;
      will-change: transform, opacity, filter;
    }

    .fact-card.leaving {
      animation: cme-card-leave 420ms cubic-bezier(0.4, 0, 1, 1) forwards;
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
      letter-spacing: -0.01em;
      padding-right: 18px;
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
      transform: scale(0.95);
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
      .hud-root, .person-pill, .fact-card, .fact-card.leaving, .telemetry-drawer, .fact-dot, .glass-sheen::before {
        animation: none !important;
        transition: none !important;
        filter: none !important;
      }
    }
  `;

  const root = document.createElement("div");
  root.className = "hud-root";
  root.setAttribute("aria-live", "polite");

  const peopleStack = document.createElement("div");
  peopleStack.className = "people-stack";

  const factsStack = document.createElement("div");
  factsStack.className = "facts-stack";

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
  root.append(peopleStack, factsStack, controlsWrap);
  shadow.append(style, root);

  const factExpiryTimers = new Map();

  function renderPeople(people) {
    peopleStack.replaceChildren();
    for (const person of (people || []).slice(0, 3)) {
      const pill = document.createElement("div");
      pill.className = "person-pill glass glass-sheen";

      const initials = document.createElement("div");
      initials.className = "initials";
      initials.textContent = person.initials || (person.name || "?").slice(0, 2).toUpperCase();

      const meta = document.createElement("div");
      meta.className = "person-meta";

      const name = document.createElement("div");
      name.className = "person-name";
      name.textContent = person.name || "";

      const sub = document.createElement("div");
      sub.className = "person-sub";
      const parts = [person.relationship];
      if (person.last_spoken_human) {
        parts.push(`Spoken ${person.last_spoken_human}`);
      }
      sub.textContent = parts.filter(Boolean).join(" · ");

      meta.append(name, sub);
      pill.append(initials, meta);
      peopleStack.appendChild(pill);
    }
  }

  function renderFacts(people) {
    for (const timer of factExpiryTimers.values()) clearTimeout(timer);
    factExpiryTimers.clear();
    factsStack.replaceChildren();

    for (const person of (people || []).slice(0, 3)) {
      for (const fact of (person.highlighted_facts || []).slice(0, 2)) {
        const card = document.createElement("div");
        card.className = "fact-card glass glass-sheen";

        const dot = document.createElement("span");
        dot.className = "fact-dot";

        const text = document.createElement("div");
        text.className = "fact-text";
        text.textContent = fact.display_text || "";

        card.append(dot, text);
        factsStack.appendChild(card);

        if (typeof fact.expires_in_ms === "number" && fact.expires_in_ms > 0) {
          const timer = setTimeout(() => {
            card.classList.add("leaving");
            card.addEventListener("animationend", () => card.remove(), { once: true });
          }, fact.expires_in_ms);
          factExpiryTimers.set(fact.fact_id, timer);
        }
      }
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
    }
    if (wsState) {
      wsVal.textContent = wsState;
    }
  }

  chrome.runtime.onMessage.addListener((message) => {
    if (!message?.type) return;

    if (message.type === "HUD_SHOW") {
      root.classList.add("visible");
      updateTelemetry(null, message.wsState || "Connecting...");
    } else if (message.type === "HUD_HIDE") {
      root.classList.remove("visible");
      renderPeople([]);
      renderFacts([]);
    } else if (message.type === "HUD_UPDATE") {
      root.classList.add("visible");
      const data = message.payload;
      if (data?.type === "context_update") {
        renderPeople(data.active_people);
        renderFacts(data.active_people);
        updateTelemetry(data.telemetry, message.wsState);
      } else {
        updateTelemetry(null, message.wsState);
      }
    }
  });
})();
