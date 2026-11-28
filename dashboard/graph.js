"use strict";
// Second-brain interactive Graph view (#/graph, T-40).
// Renders the local memory database (patient core, connected people hierarchy, facts,
// shared-keyword bridges, and optional person-to-person links from GET /api/graph)
// on a HiDPI <canvas> with spring physics and zero external dependencies.
// Uses h(), api(), icon(), initials(), plural(), ago(), lastSpoken(), formatBirthday(),
// pageHeader(), and stateBlock() from app.js (loaded after this script).

let graphCleanup = null;

function stopGraph() {
  if (graphCleanup) {
    graphCleanup();
    graphCleanup = null;
  }
}

addEventListener("hashchange", () => {
  if (!location.hash.startsWith("#/graph")) stopGraph();
});

const FONT_STACK = '"Plus Jakarta Sans", "SF Pro Display", -apple-system, "Segoe UI", Roboto, sans-serif';

// Restrained translucent tints per fact category on dark obsidian glass.
const CATEGORY_STYLES = {
  pet:      { fill: "#f0abfc", glow: "rgba(240, 171, 252, 0.26)", label: "Pet" },
  family:   { fill: "#a5b4fc", glow: "rgba(165, 180, 252, 0.26)", label: "Family" },
  location: { fill: "#7dd3fc", glow: "rgba(125, 211, 252, 0.26)", label: "Location" },
  work:     { fill: "#5eead4", glow: "rgba(94, 234, 212, 0.26)",  label: "Work" },
  hobby:    { fill: "#c4b5fd", glow: "rgba(196, 181, 253, 0.26)", label: "Hobby" },
  general:  { fill: "#e2e8f0", glow: "rgba(226, 232, 240, 0.22)", label: "General" },
};
const POST_CALL_STYLE = { fill: "#86efac", glow: "rgba(134, 239, 172, 0.34)", label: "Learned from call" };

const GRAPH_ICONS = {
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  fit: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  replay: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
  nodes: '<circle cx="12" cy="12" r="2.5"/><circle cx="5" cy="6" r="2"/><circle cx="19" cy="6" r="2"/><circle cx="6" cy="19" r="2"/><circle cx="18" cy="18" r="2"/><path d="M10.1 10.4 6.6 7.4M13.9 10.4l3.5-3M10.4 13.9l-3.1 3.5M13.8 13.8l2.8 2.8"/>',
  arrowRight: '<path d="M5 12h14M13 5l7 7-7 7"/>',
};

function gIcon(name) {
  const s = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  s.setAttribute("viewBox", "0 0 24 24");
  s.setAttribute("class", "icon");
  s.setAttribute("aria-hidden", "true");
  s.innerHTML = GRAPH_ICONS[name];
  return s;
}

// Critically / under-damped 1D spring step (Apple damping ratio + response seconds).
function stepSpring(val, vel, target, dt, response = 0.36, damping = 1.0) {
  const omega = (2 * Math.PI) / Math.max(response, 0.05);
  const f = omega * omega * (target - val) - 2 * damping * omega * vel;
  vel += f * dt;
  val += vel * dt;
  return [val, vel];
}

function easeOutCubic(t) {
  const u = 1 - Math.min(Math.max(t, 0), 1);
  return 1 - u * u * u;
}

function quadPoint(ax, ay, cx, cy, bx, by, t) {
  const inv = 1 - t;
  return [
    inv * inv * ax + 2 * inv * t * cx + t * t * bx,
    inv * inv * ay + 2 * inv * t * cy + t * t * by,
  ];
}

function edgeControlPoint(a, b, curve) {
  const mx = (a.x + b.x) * 0.5;
  const my = (a.y + b.y) * 0.5;
  if (!curve) return [mx, my];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  return [mx - (dy / len) * curve, my + (dx / len) * curve];
}

function truncateText(s, max) {
  return s.length > max ? s.slice(0, max - 1).trimEnd() + "…" : s;
}

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Infer parent profile for each person from relationship text (e.g. "Friend of Jafar" -> Jafar,
// "Timur's Girlfriend" -> Timur, "Your Grandson" -> core) and optional explicit links.
function resolvePersonParents(others, coreId, apiGraph) {
  const parentOf = new Map();
  const byId = new Map(others.map((p) => [p.id, p]));

  // Candidate name tokens sorted longest-first so full names match before first names.
  const firstCounts = new Map();
  for (const p of others) {
    const first = p.name.trim().split(/\s+/)[0].toLowerCase();
    if (first.length >= 2) firstCounts.set(first, (firstCounts.get(first) || 0) + 1);
  }
  const matchers = [];
  for (const p of others) {
    const full = p.name.trim();
    if (full.length >= 2) matchers.push({ id: p.id, len: full.length, re: new RegExp(`(?<![\\w])${escapeRegExp(full)}(?![\\w])`, "i") });
    const first = full.split(/\s+/)[0];
    if (first && first.toLowerCase() !== full.toLowerCase() && first.length >= 3 && firstCounts.get(first.toLowerCase()) === 1) {
      matchers.push({ id: p.id, len: first.length, re: new RegExp(`(?<![\\w])${escapeRegExp(first)}(?![\\w])`, "i") });
    }
  }
  matchers.sort((a, b) => b.len - a.len);

  for (const p of others) {
    const rel = (p.relationship || "").trim();
    let chosen = coreId;
    // Explicit "your ..." always anchors directly to the patient core unless another name is explicitly present.
    for (const m of matchers) {
      if (m.id === p.id) continue;
      if (m.re.test(rel)) {
        chosen = m.id;
        break;
      }
    }
    parentOf.set(p.id, chosen);
  }

  // If GET /api/graph returns explicit profile<->profile links and a person wasn't already
  // matched by relationship text, attach them to an anchored peer when available.
  const linkEdges = [];
  if (apiGraph && Array.isArray(apiGraph.edges)) {
    for (const e of apiGraph.edges) {
      if (!e || !byId.has(e.from) || !byId.has(e.to) || e.from === e.to) continue;
      linkEdges.push(e);
    }
    for (const e of linkEdges) {
      if (parentOf.get(e.to) === coreId && !/\byour\b/i.test(byId.get(e.to).relationship || "")) {
        parentOf.set(e.to, e.from);
      }
    }
  }

  // Break any accidental cycles back to coreId so layout is always a valid tree.
  for (const p of others) {
    const seen = new Set([p.id]);
    let cur = parentOf.get(p.id);
    while (cur && cur !== coreId) {
      if (seen.has(cur)) {
        parentOf.set(p.id, coreId);
        break;
      }
      seen.add(cur);
      cur = parentOf.get(cur);
    }
  }

  return { parentOf, linkEdges };
}

// Builds the node + edge graph from /api/profiles and optional /api/graph (T-24).
function buildGraphModel(profiles, apiGraph) {
  const nodes = [];
  const edges = [];
  const byId = new Map();
  const profileIds = new Set(profiles.map((p) => p.id));

  const selfProfile = profiles.find((p) => p.is_self) || null;
  const others = profiles.filter((p) => p !== selfProfile);

  // 1. Center core node (patient profile or synthetic Anchor core)
  const coreId = selfProfile ? selfProfile.id : "__anchor_core__";
  const coreNode = {
    id: coreId,
    kind: selfProfile ? "self" : "core",
    label: selfProfile ? selfProfile.name : "Anchor",
    sub: selfProfile ? (selfProfile.relationship || "Patient") : "Memory Core",
    profile: selfProfile,
    parentId: null,
    depth: 0,
    outAngle: -Math.PI * 0.14,
    r: 36,
    x: 0, y: 0, vx: 0, vy: 0,
    tx: 0, ty: 0,
    relFromParentX: 0, relFromParentY: 0,
    scale: 0.01, scaleV: 0,
    alpha: 1, alphaV: 0,
    pulseGlow: 0,
    phase: 0,
    birthDelay: 0,
    img: null,
    imgReady: false,
    searchText: selfProfile ? `${selfProfile.name} ${selfProfile.relationship} self patient`.toLowerCase() : "anchor core",
    factCount: selfProfile ? selfProfile.facts.length : 0,
  };
  nodes.push(coreNode);
  byId.set(coreId, coreNode);

  // 2. Build connection tree from Core -> Depth 1 -> Depth 2 -> ...
  const { parentOf, linkEdges } = resolvePersonParents(others, coreId, apiGraph);
  const childrenMap = new Map([[coreId, []]]);
  for (const p of others) childrenMap.set(p.id, []);
  for (const p of others) {
    const pid = parentOf.get(p.id) || coreId;
    (childrenMap.get(pid) || childrenMap.get(coreId)).push(p);
  }

  const weightCache = new Map();
  function subtreeWeight(id) {
    if (weightCache.has(id)) return weightCache.get(id);
    const kids = childrenMap.get(id) || [];
    let w = 1;
    for (const k of kids) w += subtreeWeight(k.id);
    weightCache.set(id, w);
    return w;
  }

  const personById = new Map(others.map((p) => [p.id, p]));
  const treeRelationPairs = new Set();
  let seqIdx = 0;

  function placeSubtree(parentNode, kids, sectorCenter, sectorSpan) {
    if (!kids.length) return;
    const totalWeight = kids.reduce((acc, k) => acc + subtreeWeight(k.id), 0);
    let cursor = sectorCenter - sectorSpan * 0.5;

    kids.forEach((p, idx) => {
      const w = subtreeWeight(p.id);
      const share = kids.length === 1
        ? sectorSpan
        : 0.45 * (sectorSpan / kids.length) + 0.55 * (w / totalWeight) * sectorSpan;
      let angle;
      if (kids.length === 1) {
        // Gentle alternating curve on single-child chains (e.g. Anchor -> Jafar -> Timur -> Laura)
        // so the constellation sweeps gracefully across the wide canvas instead of a rigid straight line.
        angle = parentNode.depth === 0
          ? -0.18
          : sectorCenter + (parentNode.depth % 2 === 1 ? 0.34 : -0.32);
      } else {
        angle = cursor + share * 0.5;
      }
      cursor += share;

      const hop = parentNode.depth === 0
        ? (kids.length <= 2 ? 235 : Math.min(400, 235 + kids.length * 16))
        : (parentNode.depth === 1 ? 235 : 210);
      const factBump = Math.min(26, (p.facts.length + (parentNode.factCount || 0)) * 3);
      const stagger = parentNode.depth === 0 && kids.length > 5 && idx % 2 === 1 ? 52 : 0;
      const dist = hop + factBump + stagger;
      const relX = Math.cos(angle) * dist;
      const relY = Math.sin(angle) * dist;
      const tx = parentNode.tx + relX;
      const ty = parentNode.ty + relY;
      const depth = parentNode.depth + 1;
      const birthDelay = depth * 130 + idx * 35;

      const node = {
        id: p.id,
        kind: "person",
        label: p.name,
        sub: p.relationship,
        profile: p,
        parentId: parentNode.id,
        depth,
        outAngle: angle,
        r: 24 + Math.min(7, p.facts.length * 1.1),
        x: parentNode.tx, y: parentNode.ty, vx: 0, vy: 0,
        tx, ty,
        relFromParentX: relX,
        relFromParentY: relY,
        scale: 0.01, scaleV: 0,
        alpha: 1, alphaV: 0,
        pulseGlow: 0,
        phase: seqIdx++ * 1.37 + 0.5,
        birthDelay,
        img: null,
        imgReady: false,
        searchText: `${p.name} ${p.relationship} ${(p.conversation_starters || []).join(" ")}`.toLowerCase(),
        factCount: p.facts.length,
      };
      nodes.push(node);
      byId.set(p.id, node);

      treeRelationPairs.add([parentNode.id, p.id].sort().join("|"));
      edges.push({
        id: `rel:${parentNode.id}->${p.id}`,
        from: parentNode.id,
        to: p.id,
        kind: "relation",
        label: p.relationship,
        curve: (seqIdx % 2 === 0 ? 1 : -1) * 14,
        birthDelay: Math.max(20, birthDelay - 45),
        drawProgress: 0,
      });

      const grandKids = childrenMap.get(p.id) || [];
      const childSpan = Math.min(Math.PI * 0.72, Math.max(0.5, grandKids.length * 0.46));
      placeSubtree(node, grandKids, angle, childSpan);
    });
  }

  const rootKids = childrenMap.get(coreId) || [];
  placeSubtree(coreNode, rootKids, -Math.PI / 2, Math.PI * 2);

  // Returns the center and width of the largest empty angular gap around a person node,
  // avoiding both its incoming parent edge and any outgoing child person branches.
  function widestOpenSector(owner, kids) {
    const blocked = [];
    if (owner.kind !== "self" && owner.kind !== "core") {
      blocked.push(owner.outAngle + Math.PI); // incoming edge from parent
    }
    for (const k of kids) {
      const cn = byId.get(k.id);
      if (cn) blocked.push(cn.outAngle);
    }
    if (!blocked.length) return { center: Math.PI * 0.65, span: Math.PI * 1.4 };
    const norm = blocked.map((a) => ((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)).sort((a, b) => a - b);
    let bestGap = -1;
    let bestMid = owner.outAngle;
    for (let i = 0; i < norm.length; i++) {
      const a = norm[i];
      const b = i + 1 < norm.length ? norm[i + 1] : norm[0] + Math.PI * 2;
      const gap = b - a;
      if (gap > bestGap) {
        bestGap = gap;
        bestMid = a + gap * 0.5;
      }
    }
    return { center: bestMid, span: Math.min(Math.PI * 0.95, Math.max(0.45, bestGap * 0.58)) };
  }

  // 3. Fact satellite nodes flowering outward into each person's widest open angular gap
  const keywordIndex = new Map();
  const allOwners = selfProfile ? [selfProfile, ...others] : others;

  allOwners.forEach((p) => {
    const owner = byId.get(p.id);
    if (!owner || !p.facts.length) return;
    const photoMap = new Map((p.photos || []).map((ph) => [ph.id, ph]));
    const count = p.facts.length;
    const ownerKids = childrenMap.get(p.id) || [];

    const open = widestOpenSector(owner, ownerKids);
    const baseAngle = open.center;
    const spread = count <= 1 ? 0 : Math.min(open.span, (count - 1) * 0.48);

    const factOrbitBase = others.length > 10 ? 78 : 108;
    p.facts.forEach((f, fi) => {
      const t = count === 1 ? 0 : (fi / (count - 1)) - 0.5;
      const fAngle = baseAngle + t * spread;
      const orbitDist = (owner.kind === "self" ? factOrbitBase + 8 : factOrbitBase) + (fi % 2) * 26 + Math.min(16, count * 2);
      const relX = Math.cos(fAngle) * orbitDist;
      const relY = Math.sin(fAngle) * orbitDist;
      const tx = owner.tx + relX;
      const ty = owner.ty + relY;
      const isPostCall = f.source === "post_call";
      const catKey = (f.category || "general").toLowerCase();
      const catStyle = isPostCall ? POST_CALL_STYLE : (CATEGORY_STYLES[catKey] || CATEGORY_STYLES.general);
      const kws = Array.isArray(f.trigger_keywords) ? f.trigger_keywords : [];
      const linkedPhoto = f.photo_id ? photoMap.get(f.photo_id) || null : null;

      const fNode = {
        id: f.id,
        kind: "fact",
        label: f.display_text,
        shortLabel: truncateText(f.display_text, 34),
        sub: p.name,
        fact: f,
        profile: p,
        parentId: p.id,
        depth: owner.depth + 1,
        isPostCall,
        category: catKey,
        color: catStyle.fill,
        glow: catStyle.glow,
        keywords: kws,
        photo: linkedPhoto,
        r: isPostCall ? 11 : 9.5,
        x: owner.tx, y: owner.ty, vx: 0, vy: 0,
        tx, ty,
        relFromParentX: relX,
        relFromParentY: relY,
        scale: 0.01, scaleV: 0,
        alpha: 1, alphaV: 0,
        pulseGlow: 0,
        phase: fi * 1.9 + owner.phase,
        birthDelay: owner.birthDelay + 120 + fi * 32,
        searchText: `${f.display_text} ${f.category} ${kws.join(" ")} ${p.name} ${isPostCall ? "call learned" : "caregiver"}`.toLowerCase(),
      };
      nodes.push(fNode);
      byId.set(f.id, fNode);

      edges.push({
        id: `fact:${p.id}->${f.id}`,
        from: p.id,
        to: f.id,
        kind: "fact",
        isPostCall,
        color: catStyle.fill,
        curve: (fi % 2 === 0 ? 1 : -1) * 10,
        birthDelay: owner.birthDelay + 90 + fi * 32,
        drawProgress: 0,
      });

      for (const kw of kws) {
        const clean = kw.trim().toLowerCase();
        if (clean.length < 2) continue;
        if (!keywordIndex.has(clean)) keywordIndex.set(clean, []);
        keywordIndex.get(clean).push(fNode);
      }
    });
  });

  // 4. Additional person-to-person links from GET /api/graph (not already represented in the tree)
  const linkPairSeen = new Set(treeRelationPairs);
  for (const e of linkEdges) {
    if (!profileIds.has(e.from) || !profileIds.has(e.to)) continue;
    const pairKey = [e.from, e.to].sort().join("|");
    if (linkPairSeen.has(pairKey)) continue;
    linkPairSeen.add(pairKey);
    edges.push({
      id: `link:${pairKey}`,
      from: e.from,
      to: e.to,
      kind: "link",
      label: e.label || "linked",
      curve: 38,
      birthDelay: 380,
      drawProgress: 0,
    });
  }

  // 5. Cross-person shared-keyword bridges
  const kwBridgeSeen = new Set();
  for (const [kw, list] of keywordIndex.entries()) {
    if (list.length < 2 || list.length > 6) continue;
    for (let i = 0; i < list.length; i++) {
      for (let j = i + 1; j < list.length; j++) {
        if (list[i].parentId === list[j].parentId) continue;
        const pairKey = [list[i].id, list[j].id].sort().join("|");
        if (kwBridgeSeen.has(pairKey)) continue;
        kwBridgeSeen.add(pairKey);
        edges.push({
          id: `kw:${pairKey}`,
          from: list[i].id,
          to: list[j].id,
          kind: "keyword",
          label: `#${kw}`,
          curve: 34,
          birthDelay: 480,
          drawProgress: 0,
        });
      }
    }
  }

  // Topological order (core -> depth 1 -> depth 2 -> ... -> facts) so child targets follow live parents smoothly
  nodes.sort((a, b) => (a.kind === "fact") - (b.kind === "fact") || a.depth - b.depth);

  // Adjacency lookup
  const adj = new Map();
  for (const n of nodes) adj.set(n.id, new Set());
  for (const e of edges) {
    if (adj.has(e.from) && adj.has(e.to)) {
      adj.get(e.from).add(e.to);
      adj.get(e.to).add(e.from);
    }
  }

  // Preload profile avatar photos
  for (const n of nodes) {
    const p = n.profile;
    if (p && p.photos && p.photos.length) {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => { n.img = img; n.imgReady = true; };
      img.src = p.photos[0].url;
    }
  }

  return { nodes, edges, byId, adj, coreId, personById };
}

async function fetchOptionalGraph() {
  try {
    const res = await fetch("/api/graph");
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

async function renderGraph() {
  stopGraph();
  const [profiles, apiGraph] = await Promise.all([api("/profiles"), fetchOptionalGraph()]);

  if (!profiles.length) {
    return view.replaceChildren(
      pageHeader("Memory graph", "Explore your local database as a connected second brain."),
      stateBlock("empty", "users", "Your second brain is empty",
        "Enrol family members and add facts to watch their memory constellation come alive.",
        h("a", { class: "btn primary", href: "#/add" }, icon("plus"), "Add person"))
    );
  }

  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const graph = buildGraphModel(profiles, apiGraph);
  const personCount = profiles.length;
  const factCount = profiles.reduce((acc, p) => acc + p.facts.length, 0);
  const linkCount = graph.edges.filter((e) => e.kind === "link" || e.kind === "keyword").length;

  // Interactive state
  let alive = true;
  let showFacts = true;
  let searchQuery = "";
  let hoveredId = null;
  let selectedId = null;
  let bloomStart = performance.now();

  // Camera state (critically damped springs + Apple-style inertial pan)
  const cam = {
    x: 0, y: 0, vx: 0, vy: 0,
    zoom: 1, zoomV: 0,
    targetX: 0, targetY: 0, targetZoom: 1,
    mode: "spring",
  };

  const pointer = {
    sx: -9999, sy: -9999,
    wx: 0, wy: 0,
    inside: false,
    down: false,
    moved: false,
    downX: 0, downY: 0,
    dragNode: null,
    dragOffX: 0, dragOffY: 0,
    panStartCamX: 0, panStartCamY: 0,
    samples: [],
  };

  // Minimalist ambient field (50% fewer particles, subtler alpha)
  const stardust = Array.from({ length: 32 }, (_, i) => ({
    x: (Math.sin(i * 127.1) * 0.5 + 0.5) * 2 - 1,
    y: (Math.sin(i * 311.7) * 0.5 + 0.5) * 2 - 1,
    z: 0.2 + (i % 4) * 0.12,
    r: 0.6 + (i % 3) * 0.35,
    a: 0.06 + (i % 5) * 0.025,
    twinkle: i * 0.9,
  }));
  const pulses = [];
  const ripples = [];
  let nextAmbientPulseAt = performance.now() + 1200;

  // ------------------------------------------------------------------ DOM
  view.classList.add("graph-mode");

  const canvas = h("canvas", {
    class: "graph-canvas",
    role: "img",
    "aria-label": `Interactive memory graph of ${plural(personCount, "person")} and ${plural(factCount, "fact")}`,
    tabindex: "0",
  });

  const searchInput = h("input", {
    type: "text",
    class: "graph-search-input",
    placeholder: "Filter people, facts, keywords…",
    "aria-label": "Filter memory graph",
    oninput: () => {
      searchQuery = searchInput.value.trim().toLowerCase();
      clearSearchBtn.hidden = !searchQuery;
      if (searchQuery) {
        const hits = graph.nodes.filter((n) => isNodeVisible(n) && n.searchText.includes(searchQuery));
        if (hits.length === 1) {
          flyToNode(hits[0], 1.25);
          spawnNodeCascade(hits[0], true);
        }
      }
    },
  });
  const clearSearchBtn = h("button", {
    type: "button",
    class: "graph-search-clear",
    title: "Clear filter",
    "aria-label": "Clear filter",
    hidden: true,
    onclick: () => {
      searchInput.value = "";
      searchQuery = "";
      clearSearchBtn.hidden = true;
      searchInput.focus();
    },
  }, icon("x"));

  const factsBtn = h("button", {
    type: "button",
    class: "graph-pill active",
    "aria-pressed": "true",
    title: "Toggle fact satellites",
    onclick: () => {
      showFacts = !showFacts;
      factsBtn.classList.toggle("active", showFacts);
      factsBtn.setAttribute("aria-pressed", String(showFacts));
      if (!showFacts && selectedId && graph.byId.get(selectedId)?.kind === "fact") {
        setSelected(null);
      }
      if (showFacts && !reducedMotion) {
        for (const n of graph.nodes) {
          if (n.kind === "fact") {
            const p = graph.byId.get(n.parentId);
            if (p) {
              n.x = p.x; n.y = p.y;
              n.vx = n.relFromParentX * 3.0;
              n.vy = n.relFromParentY * 3.0;
              n.scale = 0.2;
            }
          }
        }
        fireGlobalWave();
      }
    },
  }, gIcon("nodes"), h("span", {}, "Facts"));

  const replayBtn = h("button", {
    type: "button",
    class: "graph-pill",
    title: "Replay entrance bloom animation",
    onclick: () => replayBloom(),
  }, gIcon("replay"), h("span", {}, "Replay"));

  const fitBtn = h("button", {
    type: "button",
    class: "graph-pill",
    title: "Fit whole graph in view (0)",
    onclick: () => fitView(),
  }, gIcon("fit"), h("span", {}, "Fit"));

  const inspector = h("aside", {
    class: "graph-inspector glass",
    "aria-label": "Selected memory details",
    "aria-hidden": "true",
  });

  const statsText = `${personCount} ${personCount === 1 ? "person" : "people"} · ${factCount} ${factCount === 1 ? "memory" : "memories"}` +
    (linkCount ? ` · ${plural(linkCount, "bridge")}` : "");

  const legend = h("div", { class: "graph-legend glass" },
    h("span", { class: "graph-stat" }, statsText),
    h("span", { class: "graph-dot-item" }, h("i", { class: "gdot gcore" }), "Core"),
    h("span", { class: "graph-dot-item" }, h("i", { class: "gdot gperson" }), "Person"),
    h("span", { class: "graph-dot-item" }, h("i", { class: "gdot gfact" }), "Fact"),
    h("span", { class: "graph-dot-item" }, h("i", { class: "gdot gpost" }), "From call"),
    h("span", { class: "graph-hint" }, "Drag nodes · Scroll zoom"));

  const stage = h("section", { class: "graph-stage" },
    canvas,
    h("div", { class: "graph-hud-top" },
      h("div", { class: "graph-search glass" }, gIcon("search"), searchInput, clearSearchBtn),
      h("div", { class: "graph-controls" }, factsBtn, replayBtn, fitBtn)),
    inspector,
    legend);

  view.replaceChildren(
    pageHeader("Memory graph", "Your local database as a connected second brain — follow relationships or click any node."),
    stage);

  // ---------------------------------------------------------------- helpers
  const ctx = canvas.getContext("2d");
  let width = 800;
  let height = 600;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  function resizeCanvas() {
    const rect = stage.getBoundingClientRect();
    width = Math.max(320, rect.width);
    height = Math.max(420, rect.height);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = width + "px";
    canvas.style.height = height + "px";
  }

  function screenToWorld(sx, sy) {
    return [
      (sx - width * 0.5) / cam.zoom + cam.x,
      (sy - height * 0.5) / cam.zoom + cam.y,
    ];
  }

  function isNodeVisible(n) {
    return showFacts || n.kind !== "fact";
  }

  function nodeMatchesSearch(n) {
    if (!searchQuery) return true;
    if (n.searchText.includes(searchQuery)) return true;
    if (n.kind === "person" || n.kind === "self") {
      return (n.profile?.facts || []).some((f) => {
        const fn = graph.byId.get(f.id);
        return fn && fn.searchText.includes(searchQuery);
      });
    }
    return false;
  }

  function fitView(instant = false) {
    const vis = graph.nodes.filter(isNodeVisible);
    if (!vis.length) return;
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
    for (const n of vis) {
      const pad = n.r + 56;
      minX = Math.min(minX, n.tx - pad);
      maxX = Math.max(maxX, n.tx + pad);
      minY = Math.min(minY, n.ty - pad);
      maxY = Math.max(maxY, n.ty + pad);
    }
    const gw = Math.max(260, maxX - minX);
    const gh = Math.max(260, maxY - minY);
    const padX = selectedId && width > 860 ? 360 : 72;
    const padY = 120;
    const z = Math.min(1.12, Math.max(0.32, Math.min((width - padX) / gw, (height - padY) / gh)));
    const cx = (minX + maxX) * 0.5 + (selectedId && width > 860 ? 115 / z : 0);
    const cy = (minY + maxY) * 0.5;
    cam.targetX = cx;
    cam.targetY = cy;
    cam.targetZoom = z;
    cam.mode = "spring";
    if (instant || reducedMotion) {
      cam.x = cx; cam.y = cy; cam.zoom = z;
      cam.vx = cam.vy = cam.zoomV = 0;
    }
  }

  function flyToNode(node, desiredZoom) {
    if (!node) return;
    const z = desiredZoom || (node.kind === "fact" ? 1.32 : 1.12);
    const shiftRight = width > 860 ? 135 / z : 0;
    const shiftDown = width <= 860 ? 105 / z : 0;
    cam.targetX = node.x + shiftRight;
    cam.targetY = node.y + shiftDown;
    cam.targetZoom = z;
    cam.mode = "spring";
    if (reducedMotion) {
      cam.x = cam.targetX; cam.y = cam.targetY; cam.zoom = z;
    }
  }

  // ------------------------------------------------------- Synaptic pulses
  function spawnRipple(x, y, maxR, color = "rgba(255, 255, 255, 0.32)", duration = 760) {
    if (reducedMotion) return;
    ripples.push({ x, y, r: 8, maxR, color, start: performance.now(), duration });
    if (ripples.length > 28) ripples.shift();
  }

  function spawnPulse(edge, reverse = false, opts = {}) {
    if (reducedMotion) return;
    const a = graph.byId.get(reverse ? edge.to : edge.from);
    const b = graph.byId.get(reverse ? edge.from : edge.to);
    if (!a || !b || !isNodeVisible(a) || !isNodeVisible(b)) return;
    pulses.push({
      edge,
      reverse,
      t: 0,
      speed: opts.speed || (edge.kind === "relation" ? 0.95 : 1.1) + Math.random() * 0.2,
      color: opts.color || (edge.isPostCall ? "#86efac" : edge.kind === "link" ? "#c4b5fd" : "#ffffff"),
      size: opts.size || 2.1,
      onArrive: opts.onArrive || null,
    });
    if (pulses.length > 48) pulses.shift();
  }

  function spawnNodeCascade(node, dramatic = false) {
    if (!node || reducedMotion) return;
    node.pulseGlow = 0.65;
    spawnRipple(node.x, node.y, node.r + (dramatic ? 52 : 34),
      node.isPostCall ? "rgba(134, 239, 172, 0.34)" : "rgba(255, 255, 255, 0.3)", dramatic ? 780 : 540);

    for (const e of graph.edges) {
      if (e.from === node.id) {
        spawnPulse(e, false, { speed: dramatic ? 1.25 : 1.0, size: dramatic ? 2.4 : 2.0 });
      } else if (e.to === node.id) {
        spawnPulse(e, true, { speed: dramatic ? 1.25 : 1.0, size: dramatic ? 2.4 : 2.0 });
      }
    }
  }

  // Recursive neural cascade down the connection tree: Core -> Depth 1 -> Depth 2 -> ... -> Facts
  function fireWaveFrom(nodeId) {
    if (!alive) return;
    const outEdges = graph.edges.filter((e) => e.from === nodeId);
    outEdges.forEach((e, idx) => {
      if (e.kind === "fact" && !showFacts) return;
      setTimeout(() => {
        if (!alive) return;
        spawnPulse(e, false, {
          speed: e.kind === "relation" ? 1.25 : 1.4,
          size: e.kind === "relation" ? 2.5 : 2.0,
          onArrive: (targetNode) => {
            if (e.kind === "relation") {
              spawnRipple(targetNode.x, targetNode.y, targetNode.r + 36, "rgba(255, 255, 255, 0.28)", 620);
              fireWaveFrom(targetNode.id);
            }
          },
        });
      }, idx * 45);
    });
  }

  function fireGlobalWave() {
    const core = graph.byId.get(graph.coreId);
    if (!core) return;
    core.pulseGlow = 0.7;
    spawnRipple(core.x, core.y, 110, "rgba(255, 255, 255, 0.36)", 900);
    fireWaveFrom(core.id);
  }

  function replayBloom() {
    bloomStart = performance.now();
    pulses.length = 0;
    ripples.length = 0;
    for (const n of graph.nodes) {
      const parent = n.parentId ? graph.byId.get(n.parentId) : null;
      if (!parent) {
        n.x = 0; n.y = 0; n.vx = 0; n.vy = 0;
        n.scale = reducedMotion ? 1 : 0.08;
      } else {
        n.x = parent.tx * 0.25;
        n.y = parent.ty * 0.25;
        n.vx = n.relFromParentX * 1.8;
        n.vy = n.relFromParentY * 1.8;
        n.scale = reducedMotion ? 1 : 0.01;
      }
      n.scaleV = 0;
      n.pulseGlow = 0;
    }
    for (const e of graph.edges) e.drawProgress = reducedMotion ? 1 : 0;
    fitView(true);
    if (!reducedMotion) {
      spawnRipple(0, 0, 115, "rgba(255, 255, 255, 0.36)", 900);
      setTimeout(() => { if (alive) fireGlobalWave(); }, 620);
    }
  }

  // ------------------------------------------------------------- Inspector
  function renderInspector(node) {
    if (!node) {
      inspector.classList.remove("open");
      inspector.setAttribute("aria-hidden", "true");
      return;
    }

    const closeBtn = h("button", {
      type: "button",
      class: "icon-btn",
      title: "Close details (Esc)",
      "aria-label": "Close details",
      onclick: () => setSelected(null),
    }, icon("x"));

    const body = [];

    if (node.kind === "core") {
      body.push(
        h("div", { class: "gi-head" },
          h("div", { class: "gi-title-wrap" },
            h("span", { class: "tag accent" }, "Memory Core"),
            h("h2", {}, "Anchor"),
            h("p", { class: "muted small" }, "Local second brain")),
          closeBtn),
        h("p", { class: "gi-copy" },
          "Enrol a patient (SELF) profile in Add person to place them at the center of this constellation."),
        h("div", { class: "gi-stats" },
          h("div", { class: "gi-stat" }, h("strong", {}, String(personCount)), h("span", {}, "People")),
          h("div", { class: "gi-stat" }, h("strong", {}, String(factCount)), h("span", {}, "Facts"))),
        h("div", { class: "row-actions" },
          h("a", { class: "btn primary", href: "#/add" }, icon("plus"), "Add person")));
    } else if (node.kind === "person" || node.kind === "self") {
      const p = node.profile;
      const parentNode = node.parentId ? graph.byId.get(node.parentId) : null;
      const factItems = p.facts.length
        ? h("ul", { class: "gi-facts" }, p.facts.map((f) =>
            h("li", {},
              h("button", {
                type: "button",
                class: "gi-fact-btn",
                onclick: () => {
                  if (!showFacts) factsBtn.click();
                  setSelected(f.id);
                },
              },
                h("span", { class: "gi-fact-dot" + (f.source === "post_call" ? " post" : "") }),
                h("span", { class: "gi-fact-text" }, f.display_text)))))
        : h("p", { class: "empty-line" }, "No facts recorded yet.");

      const starters = (p.conversation_starters || []).length
        ? h("div", { class: "gi-section" },
            h("h3", { class: "section-label" }, "Conversation starters"),
            h("ul", { class: "gi-starters" }, p.conversation_starters.map((s) => h("li", {}, s))))
        : null;

      const viaChip = parentNode && parentNode.kind === "person"
        ? h("button", {
            type: "button",
            class: "chip gi-chip-btn",
            onclick: () => setSelected(parentNode.id),
          }, `Via ${parentNode.label}`)
        : null;

      body.push(
        h("div", { class: "gi-head" },
          avatar(p, "md"),
          h("div", { class: "gi-title-wrap" },
            h("h2", {}, p.name),
            h("p", { class: "muted small" }, p.relationship)),
          closeBtn),
        h("div", { class: "chips" },
          p.is_self ? h("span", { class: "tag accent" }, "Self") : null,
          viaChip,
          h("span", { class: "tag" }, icon("clock"), lastSpoken(p)),
          p.birthday ? h("span", { class: "tag" }, icon("calendar"), formatBirthday(p.birthday)) : null),
        h("div", { class: "gi-section" },
          h("div", { class: "gi-section-head" },
            h("h3", { class: "section-label" }, "Connected memories"),
            h("span", { class: "count" }, String(p.facts.length))),
          factItems),
        starters,
        h("div", { class: "gi-foot" },
          h("a", { class: "btn primary", href: "#/people/" + p.id }, "Open profile", gIcon("arrowRight"))));
    } else if (node.kind === "fact") {
      const f = node.fact;
      const p = node.profile;
      const kwChips = node.keywords.length
        ? h("div", { class: "gi-section" },
            h("h3", { class: "section-label" }, "Trigger keywords"),
            h("div", { class: "chips" }, node.keywords.map((kw) =>
              h("button", {
                type: "button",
                class: "chip gi-chip-btn",
                title: `Highlight all memories matching "${kw}"`,
                onclick: () => {
                  searchInput.value = kw;
                  searchQuery = kw.toLowerCase();
                  clearSearchBtn.hidden = false;
                  spawnNodeCascade(node, true);
                },
              }, kw))))
        : null;

      const photoFigure = node.photo
        ? h("figure", { class: "gi-photo" },
            h("img", { src: node.photo.url, alt: node.photo.caption || f.display_text }),
            node.photo.caption ? h("figcaption", {}, node.photo.caption) : null)
        : null;

      body.push(
        h("div", { class: "gi-head" },
          h("div", { class: "gi-title-wrap" },
            h("div", { class: "chips", style: "margin-bottom:8px" },
              h("span", { class: "tag" + (node.isPostCall ? " ok" : "") },
                node.isPostCall ? "Learned from call" : "Caregiver memory"),
              h("span", { class: "tag" }, f.category || "general")),
            h("h2", { class: "gi-fact-heading" }, f.display_text)),
          closeBtn),
        photoFigure,
        h("p", { class: "muted small" },
          "Belongs to ",
          h("button", {
            type: "button",
            class: "gi-inline-link",
            onclick: () => setSelected(p.id),
          }, p.name),
          f.created_at ? ` · added ${ago(f.created_at)}` : ""),
        kwChips,
        h("div", { class: "gi-foot" },
          h("button", { type: "button", class: "btn", onclick: () => setSelected(p.id) },
            icon("user"), p.name),
          h("a", { class: "btn primary", href: "#/people/" + p.id }, "Open profile", gIcon("arrowRight"))));
    }

    inspector.replaceChildren(...body.filter(Boolean));
    inspector.classList.add("open");
    inspector.setAttribute("aria-hidden", "false");
  }

  function setSelected(id) {
    selectedId = id;
    const node = id ? graph.byId.get(id) : null;
    renderInspector(node);
    if (node) {
      flyToNode(node);
      spawnNodeCascade(node, true);
    } else {
      fitView();
    }
  }

  // ----------------------------------------------------- Hit testing & input
  function hitTest(wx, wy) {
    for (let i = graph.nodes.length - 1; i >= 0; i--) {
      const n = graph.nodes[i];
      if (!isNodeVisible(n)) continue;
      const hitR = n.r * Math.max(1, n.scale) + 8 / cam.zoom;
      const dx = wx - n.x;
      const dy = wy - n.y;
      if (dx * dx + dy * dy <= hitR * hitR) return n;
    }
    return null;
  }

  function recordSample(x, y) {
    const now = performance.now();
    pointer.samples.push({ x, y, t: now });
    while (pointer.samples.length > 6 || (pointer.samples.length > 1 && now - pointer.samples[0].t > 90)) {
      pointer.samples.shift();
    }
  }

  function releaseVelocity() {
    if (pointer.samples.length < 2) return [0, 0];
    const first = pointer.samples[0];
    const last = pointer.samples[pointer.samples.length - 1];
    const dt = Math.max((last.t - first.t) / 1000, 0.012);
    return [(last.x - first.x) / dt, (last.y - first.y) / dt];
  }

  function updatePointerCoords(e) {
    const rect = canvas.getBoundingClientRect();
    pointer.sx = e.clientX - rect.left;
    pointer.sy = e.clientY - rect.top;
    [pointer.wx, pointer.wy] = screenToWorld(pointer.sx, pointer.sy);
  }

  canvas.addEventListener("pointerdown", (e) => {
    if (e.button !== 0) return;
    canvas.setPointerCapture(e.pointerId);
    updatePointerCoords(e);
    pointer.down = true;
    pointer.moved = false;
    pointer.downX = pointer.sx;
    pointer.downY = pointer.sy;
    pointer.samples = [];
    recordSample(pointer.sx, pointer.sy);

    const hit = hitTest(pointer.wx, pointer.wy);
    if (hit) {
      pointer.dragNode = hit;
      pointer.dragOffX = hit.x - pointer.wx;
      pointer.dragOffY = hit.y - pointer.wy;
      hit.vx = 0; hit.vy = 0;
      hit.pulseGlow = Math.max(hit.pulseGlow, 0.45);
      canvas.style.cursor = "grabbing";
    } else {
      pointer.dragNode = null;
      pointer.panStartCamX = cam.x;
      pointer.panStartCamY = cam.y;
      cam.mode = "drag";
      cam.vx = 0; cam.vy = 0;
      canvas.style.cursor = "grabbing";
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    pointer.inside = true;
    updatePointerCoords(e);

    if (!pointer.down) {
      const hit = hitTest(pointer.wx, pointer.wy);
      const nextHover = hit ? hit.id : null;
      if (nextHover !== hoveredId) {
        hoveredId = nextHover;
        if (hit && !reducedMotion) {
          hit.pulseGlow = Math.max(hit.pulseGlow, 0.35);
          const incident = graph.edges.filter((ed) => (ed.from === hit.id || ed.to === hit.id));
          if (incident.length) {
            const pick = incident[Math.floor(Math.random() * incident.length)];
            spawnPulse(pick, pick.to === hit.id, { speed: 1.05, size: 1.9 });
          }
        }
      }
      canvas.style.cursor = hit ? "pointer" : "grab";
      return;
    }

    recordSample(pointer.sx, pointer.sy);
    if (Math.hypot(pointer.sx - pointer.downX, pointer.sy - pointer.downY) > 6) {
      pointer.moved = true;
    }

    if (pointer.dragNode) {
      const n = pointer.dragNode;
      n.x = pointer.wx + pointer.dragOffX;
      n.y = pointer.wy + pointer.dragOffY;
      n.vx = 0; n.vy = 0;
    } else {
      cam.x = pointer.panStartCamX - (pointer.sx - pointer.downX) / cam.zoom;
      cam.y = pointer.panStartCamY - (pointer.sy - pointer.downY) / cam.zoom;
      cam.targetX = cam.x;
      cam.targetY = cam.y;
    }
  });

  function onPointerRelease(e) {
    if (!pointer.down) return;
    if (canvas.hasPointerCapture(e.pointerId)) canvas.releasePointerCapture(e.pointerId);
    updatePointerCoords(e);
    const [svx, svy] = releaseVelocity();

    if (pointer.dragNode) {
      const n = pointer.dragNode;
      if (!pointer.moved) {
        setSelected(selectedId === n.id ? null : n.id);
      } else {
        const clampV = 1200;
        n.vx = Math.max(-clampV, Math.min(clampV, svx / cam.zoom));
        n.vy = Math.max(-clampV, Math.min(clampV, svy / cam.zoom));
        const parent = n.parentId ? graph.byId.get(n.parentId) : null;
        if (parent) {
          n.relFromParentX = n.relFromParentX * 0.4 + (n.x - parent.x) * 0.6;
          n.relFromParentY = n.relFromParentY * 0.4 + (n.y - parent.y) * 0.6;
          n.tx = parent.x + n.relFromParentX;
          n.ty = parent.y + n.relFromParentY;
        }
        spawnNodeCascade(n, false);
      }
      pointer.dragNode = null;
    } else {
      if (!pointer.moved) {
        if (selectedId) setSelected(null);
      } else {
        cam.vx = -svx / cam.zoom;
        cam.vy = -svy / cam.zoom;
        cam.mode = "inertia";
      }
    }

    pointer.down = false;
    canvas.style.cursor = hoveredId ? "pointer" : "grab";
  }

  canvas.addEventListener("pointerup", onPointerRelease);
  canvas.addEventListener("pointercancel", onPointerRelease);
  canvas.addEventListener("pointerleave", () => {
    pointer.inside = false;
    if (!pointer.down) hoveredId = null;
  });

  canvas.addEventListener("dblclick", (e) => {
    updatePointerCoords(e);
    const hit = hitTest(pointer.wx, pointer.wy);
    if (hit && hit.profile) {
      location.hash = "#/people/" + hit.profile.id;
    } else {
      fitView();
    }
  });

  canvas.addEventListener("wheel", (e) => {
    e.preventDefault();
    updatePointerCoords(e);
    const factor = Math.exp(-e.deltaY * 0.0014);
    const nextZoom = Math.max(0.35, Math.min(2.8, cam.targetZoom * factor));
    const wxBefore = (pointer.sx - width * 0.5) / cam.targetZoom + cam.targetX;
    const wyBefore = (pointer.sy - height * 0.5) / cam.targetZoom + cam.targetY;
    cam.targetZoom = nextZoom;
    cam.targetX = wxBefore - (pointer.sx - width * 0.5) / nextZoom;
    cam.targetY = wyBefore - (pointer.sy - height * 0.5) / nextZoom;
    cam.mode = "spring";
  }, { passive: false });

  function onKeyDown(e) {
    if (document.activeElement && document.activeElement.matches("input, textarea")) {
      if (e.key === "Escape") {
        searchInput.blur();
        if (searchQuery) clearSearchBtn.click();
      }
      return;
    }
    if (e.key === "Escape") {
      if (selectedId) setSelected(null);
    } else if (e.key === "0" || e.key === "f") {
      fitView();
    }
  }
  window.addEventListener("keydown", onKeyDown);

  // ------------------------------------------------------- Simulation step
  function stepSimulation(now, dt) {
    const elapsed = now - bloomStart;
    const focusId = hoveredId || selectedId;
    const focusNeighbors = focusId ? graph.adj.get(focusId) : null;

    // 1. Camera update
    if (cam.mode === "spring") {
      [cam.x, cam.vx] = stepSpring(cam.x, cam.vx, cam.targetX, dt, 0.42, 1.0);
      [cam.y, cam.vy] = stepSpring(cam.y, cam.vy, cam.targetY, dt, 0.42, 1.0);
      [cam.zoom, cam.zoomV] = stepSpring(cam.zoom, cam.zoomV, cam.targetZoom, dt, 0.34, 1.0);
    } else if (cam.mode === "inertia") {
      const decay = Math.pow(0.91, dt * 60);
      cam.x += cam.vx * dt;
      cam.y += cam.vy * dt;
      cam.vx *= decay;
      cam.vy *= decay;
      cam.targetX = cam.x;
      cam.targetY = cam.y;
      [cam.zoom, cam.zoomV] = stepSpring(cam.zoom, cam.zoomV, cam.targetZoom, dt, 0.34, 1.0);
    }

    // 2. Node physics + springs (topological order: parent positions propagate cleanly down the tree)
    for (const n of graph.nodes) {
      const born = reducedMotion || elapsed >= n.birthDelay;
      const visible = isNodeVisible(n);

      if (n.parentId) {
        const parent = graph.byId.get(n.parentId);
        if (parent) {
          n.tx = visible ? parent.x + n.relFromParentX : parent.x;
          n.ty = visible ? parent.y + n.relFromParentY : parent.y;
        }
      }

      const isFocused = n.id === focusId;
      const isNeighbor = focusNeighbors ? focusNeighbors.has(n.id) : false;
      const matches = nodeMatchesSearch(n);

      let targetScale = 1;
      if (!born || !visible) targetScale = 0.01;
      else if (isFocused) targetScale = n.kind === "fact" ? 1.32 : 1.12;
      else if (isNeighbor) targetScale = 1.04;
      else if (searchQuery && matches) targetScale = 1.12;

      let targetAlpha = 1;
      if (!born || !visible) targetAlpha = 0;
      else if (searchQuery) targetAlpha = matches ? 1 : 0.14;
      else if (focusId) targetAlpha = (isFocused || isNeighbor) ? 1 : 0.24;

      if (reducedMotion) {
        n.scale = targetScale;
        n.alpha = targetAlpha;
      } else {
        const bounce = born && n.scale < 0.7 ? 0.76 : 0.9;
        [n.scale, n.scaleV] = stepSpring(n.scale, n.scaleV, targetScale, dt, 0.34, bounce);
        [n.alpha, n.alphaV] = stepSpring(n.alpha, n.alphaV, targetAlpha, dt, 0.26, 1.0);
      }

      n.pulseGlow = Math.max(0, n.pulseGlow - dt * 1.45);

      if (pointer.dragNode === n || !born) continue;

      if (reducedMotion) {
        n.x = n.tx; n.y = n.ty;
        continue;
      }

      const breathAmp = n.kind === "core" || n.kind === "self" ? 1.8 : n.kind === "person" ? 3.5 : 2.8;
      const bx = n.tx + Math.cos(now * 0.0005 + n.phase) * breathAmp;
      const by = n.ty + Math.sin(now * 0.00065 + n.phase * 1.3) * breathAmp;

      const kHome = n.kind === "core" || n.kind === "self" ? 18 : n.kind === "person" ? 13.5 : 16;
      n.vx += (bx - n.x) * kHome * dt;
      n.vy += (by - n.y) * kHome * dt;
    }

    // Pairwise soft repulsion among visible nodes
    if (!reducedMotion) {
      const len = graph.nodes.length;
      for (let i = 0; i < len; i++) {
        const a = graph.nodes[i];
        if (!isNodeVisible(a) || a.alpha < 0.08) continue;
        for (let j = i + 1; j < len; j++) {
          const b = graph.nodes[j];
          if (!isNodeVisible(b) || b.alpha < 0.08) continue;
          const bothPeople = a.kind !== "fact" && b.kind !== "fact";
          const bothFacts = a.kind === "fact" && b.kind === "fact";
          const minDist = a.r + b.r + (bothPeople ? 76 : bothFacts ? 26 : 38);
          const dx = b.x - a.x;
          const dy = b.y - a.y;
          const d2 = dx * dx + dy * dy;
          if (d2 > 0.01 && d2 < minDist * minDist) {
            const d = Math.sqrt(d2);
            const push = ((minDist - d) / minDist) * (bothPeople ? 320 : 210) * dt;
            const nx = dx / d;
            const ny = dy / d;
            if (pointer.dragNode !== a && a.id !== graph.coreId) { a.vx -= nx * push; a.vy -= ny * push; }
            if (pointer.dragNode !== b && b.id !== graph.coreId) { b.vx += nx * push; b.vy += ny * push; }
          }
        }
      }

      const damping = Math.pow(0.84, dt * 60);
      for (const n of graph.nodes) {
        if (pointer.dragNode === n) continue;
        n.vx *= damping;
        n.vy *= damping;
        n.x += n.vx * dt;
        n.y += n.vy * dt;
      }
    }

    // 3. Edge entrance draw progress
    for (const e of graph.edges) {
      if (reducedMotion) {
        e.drawProgress = 1;
      } else {
        const p = (elapsed - e.birthDelay) / 480;
        e.drawProgress = easeOutCubic(p);
      }
    }

    // 4. Calm ambient synaptic pulses
    if (!reducedMotion && now >= nextAmbientPulseAt && graph.edges.length) {
      const activeEdges = graph.edges.filter((e) => {
        const a = graph.byId.get(e.from);
        const b = graph.byId.get(e.to);
        return a && b && isNodeVisible(a) && isNodeVisible(b) && e.drawProgress > 0.95;
      });
      if (activeEdges.length) {
        const pick = activeEdges[Math.floor(Math.random() * activeEdges.length)];
        spawnPulse(pick, Math.random() < 0.25);
      }
      nextAmbientPulseAt = now + 1100 + Math.random() * 900;
    }

    for (let i = pulses.length - 1; i >= 0; i--) {
      const p = pulses[i];
      p.t += p.speed * dt;
      if (p.t >= 1) {
        const target = graph.byId.get(p.reverse ? p.edge.from : p.edge.to);
        if (target) {
          target.pulseGlow = Math.min(0.65, target.pulseGlow + 0.45);
          spawnRipple(target.x, target.y, target.r + 18,
            target.isPostCall ? "rgba(134, 239, 172, 0.24)" : "rgba(255, 255, 255, 0.2)", 440);
          if (p.onArrive) p.onArrive(target);
        }
        pulses.splice(i, 1);
      }
    }

    for (let i = ripples.length - 1; i >= 0; i--) {
      const rp = ripples[i];
      const u = (now - rp.start) / rp.duration;
      if (u >= 1) ripples.splice(i, 1);
      else rp.progress = u;
    }
  }

  // ------------------------------------------------------------- Rendering
  function drawPillLabel(text, x, y, { font, color, bg, border, alpha = 1, padX = 9, padY = 4 }) {
    if (alpha <= 0.02) return;
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.font = font;
    const tw = ctx.measureText(text).width;
    const w = tw + padX * 2;
    const hPx = padY * 2 + 13;
    const rx = x - w * 0.5;
    const ry = y - hPx * 0.5;
    const r = hPx * 0.5;

    ctx.beginPath();
    ctx.roundRect(rx, ry, w, hPx, r);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = color;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(text, x, y + 0.5);
    ctx.restore();
  }

  function renderFrame(now) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    const focusId = hoveredId || selectedId;
    const focusNeighbors = focusId ? graph.adj.get(focusId) : null;

    // Layer 0: Minimalist depth vignette + subtle pointer spotlight + quiet stardust
    const bgGrad = ctx.createRadialGradient(width * 0.5, height * 0.46, 20, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
    bgGrad.addColorStop(0, "rgba(148, 163, 224, 0.035)");
    bgGrad.addColorStop(0.55, "rgba(15, 18, 28, 0.02)");
    bgGrad.addColorStop(1, "rgba(5, 6, 10, 0)");
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, width, height);

    if (pointer.inside && !reducedMotion) {
      const pg = ctx.createRadialGradient(pointer.sx, pointer.sy, 0, pointer.sx, pointer.sy, 170);
      pg.addColorStop(0, "rgba(255, 255, 255, 0.028)");
      pg.addColorStop(1, "rgba(0, 0, 0, 0)");
      ctx.fillStyle = pg;
      ctx.fillRect(0, 0, width, height);
    }

    for (const s of stardust) {
      const driftX = reducedMotion ? 0 : Math.cos(now * 0.00014 + s.twinkle) * 7;
      const driftY = reducedMotion ? 0 : Math.sin(now * 0.00012 + s.twinkle) * 7;
      const sx = ((s.x * 0.5 + 0.5) * width - cam.x * s.z * 0.22 + driftX + width * 4) % width;
      const sy = ((s.y * 0.5 + 0.5) * height - cam.y * s.z * 0.22 + driftY + height * 4) % height;
      const tw = reducedMotion ? 1 : 0.7 + 0.3 * Math.sin(now * 0.0011 + s.twinkle);
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fillStyle = `rgba(226, 232, 240, ${(s.a * tw).toFixed(3)})`;
      ctx.fill();
    }

    // World transform
    ctx.save();
    ctx.translate(width * 0.5, height * 0.5);
    ctx.scale(cam.zoom, cam.zoom);
    ctx.translate(-cam.x, -cam.y);

    // Subtle hairline orbital guides around core
    const core = graph.byId.get(graph.coreId);
    if (core) {
      ctx.save();
      ctx.translate(core.x, core.y);
      [205, 390].forEach((rad, i) => {
        ctx.beginPath();
        ctx.setLineDash([2, 12]);
        ctx.arc(0, 0, rad, 0, Math.PI * 2);
        ctx.strokeStyle = `rgba(255, 255, 255, ${i === 0 ? 0.045 : 0.025})`;
        ctx.lineWidth = 1 / cam.zoom;
        ctx.stroke();
      });
      ctx.restore();
    }

    // Layer 1: Curved edges
    const edgeLabelsToDraw = [];
    for (const e of graph.edges) {
      if (e.drawProgress <= 0.01) continue;
      const a = graph.byId.get(e.from);
      const b = graph.byId.get(e.to);
      if (!a || !b || a.alpha < 0.04 || b.alpha < 0.04) continue;

      const isIncident = focusId && (e.from === focusId || e.to === focusId);
      // Keep shared-keyword bridges quiet (only revealed on focus or active search) so large graphs stay clean
      if (e.kind === "keyword" && !isIncident && !searchQuery) continue;
      const baseAlpha = Math.min(a.alpha, b.alpha);
      let strokeAlpha = e.kind === "relation" ? 0.28 : e.kind === "link" ? 0.32 : e.kind === "keyword" ? 0.22 : 0.18;
      if (isIncident) strokeAlpha = 0.72;
      else if (focusId) strokeAlpha *= 0.24;
      strokeAlpha *= baseAlpha;

      const [cx, cy] = edgeControlPoint(a, b, e.curve);
      ctx.save();
      ctx.beginPath();
      if (e.drawProgress >= 0.995) {
        ctx.moveTo(a.x, a.y);
        ctx.quadraticCurveTo(cx, cy, b.x, b.y);
      } else {
        const steps = 16;
        ctx.moveTo(a.x, a.y);
        for (let s = 1; s <= steps; s++) {
          const [px, py] = quadPoint(a.x, a.y, cx, cy, b.x, b.y, (s / steps) * e.drawProgress);
          ctx.lineTo(px, py);
        }
      }

      if (e.kind === "keyword") ctx.setLineDash([4, 6]);
      else if (e.kind === "link") ctx.setLineDash([7, 4]);

      const grad = ctx.createLinearGradient(a.x, a.y, b.x, b.y);
      if (e.isPostCall) {
        grad.addColorStop(0, `rgba(255, 255, 255, ${(strokeAlpha * 0.6).toFixed(3)})`);
        grad.addColorStop(1, `rgba(134, 239, 172, ${strokeAlpha.toFixed(3)})`);
      } else if (e.kind === "link") {
        grad.addColorStop(0, `rgba(196, 181, 253, ${strokeAlpha.toFixed(3)})`);
        grad.addColorStop(1, `rgba(125, 211, 252, ${strokeAlpha.toFixed(3)})`);
      } else if (e.kind === "keyword") {
        grad.addColorStop(0, `rgba(165, 180, 252, ${strokeAlpha.toFixed(3)})`);
        grad.addColorStop(1, `rgba(240, 171, 252, ${strokeAlpha.toFixed(3)})`);
      } else {
        grad.addColorStop(0, `rgba(255, 255, 255, ${(strokeAlpha * 0.85).toFixed(3)})`);
        grad.addColorStop(1, `rgba(203, 213, 225, ${(strokeAlpha * 0.55).toFixed(3)})`);
      }

      ctx.strokeStyle = grad;
      ctx.lineWidth = (isIncident ? 1.8 : e.kind === "relation" ? 1.25 : 0.95) / Math.sqrt(cam.zoom);
      ctx.stroke();

      // Subtle leading tip while edge is drawing in
      if (e.drawProgress > 0.05 && e.drawProgress < 0.98) {
        const [tx, ty] = quadPoint(a.x, a.y, cx, cy, b.x, b.y, e.drawProgress);
        ctx.beginPath();
        ctx.arc(tx, ty, 2.2, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(255, 255, 255, 0.65)";
        ctx.fill();
      }
      ctx.restore();

      if (e.label && e.kind !== "relation" && e.drawProgress > 0.95 && (isIncident || (e.kind === "link" && cam.zoom > 0.9))) {
        const [mx, my] = quadPoint(a.x, a.y, cx, cy, b.x, b.y, 0.5);
        edgeLabelsToDraw.push({
          text: e.label,
          x: mx, y: my,
          alpha: isIncident ? 0.92 : 0.65,
          kind: e.kind,
          highlighted: isIncident,
        });
      }
    }

    // Layer 2: Restrained traveling synaptic light pulses
    if (!reducedMotion && pulses.length) {
      ctx.save();
      ctx.globalCompositeOperation = "lighter";
      for (const p of pulses) {
        const a = graph.byId.get(p.reverse ? p.edge.to : p.edge.from);
        const b = graph.byId.get(p.reverse ? p.edge.from : p.edge.to);
        if (!a || !b || a.alpha < 0.05 || b.alpha < 0.05) continue;
        const [cx, cy] = edgeControlPoint(a, b, p.reverse ? -p.edge.curve : p.edge.curve);

        const tailSteps = 5;
        for (let k = 0; k < tailSteps; k++) {
          const tk = Math.max(0, p.t - k * 0.022);
          const [px, py] = quadPoint(a.x, a.y, cx, cy, b.x, b.y, tk);
          const fade = (1 - k / tailSteps);
          ctx.beginPath();
          ctx.arc(px, py, p.size * (0.35 + fade * 0.55), 0, Math.PI * 2);
          ctx.fillStyle = p.color;
          ctx.globalAlpha = fade * fade * 0.28 * Math.min(a.alpha, b.alpha);
          ctx.fill();
        }

        const [hx, hy] = quadPoint(a.x, a.y, cx, cy, b.x, b.y, p.t);
        const halo = ctx.createRadialGradient(hx, hy, 0, hx, hy, p.size * 2.4);
        halo.addColorStop(0, "rgba(255, 255, 255, 0.72)");
        halo.addColorStop(0.4, p.color);
        halo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.globalAlpha = 0.45 * Math.min(a.alpha, b.alpha);
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(hx, hy, p.size * 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // Layer 3: Subtle ripples
    for (const rp of ripples) {
      const u = easeOutCubic(rp.progress || 0);
      const rad = rp.r + (rp.maxR - rp.r) * u;
      const alpha = (1 - u) * 0.35;
      ctx.save();
      ctx.beginPath();
      ctx.arc(rp.x, rp.y, rad, 0, Math.PI * 2);
      ctx.strokeStyle = rp.color;
      ctx.globalAlpha = alpha;
      ctx.lineWidth = (1.3 - u * 0.8) / Math.sqrt(cam.zoom);
      ctx.stroke();
      ctx.restore();
    }

    // Layer 4: Minimalist glass nodes (draw facts first, then people, then core on top)
    const drawOrder = [...graph.nodes].sort((a, b) => {
      const rank = (n) => (n.id === focusId ? 4 : n.kind === "core" || n.kind === "self" ? 3 : n.kind === "person" ? 2 : 1);
      return rank(a) - rank(b);
    });

    for (const n of drawOrder) {
      if (n.alpha <= 0.02 || n.scale <= 0.04) continue;
      const r = n.r * n.scale;
      const isFocused = n.id === focusId;
      const isSelected = n.id === selectedId;
      const isMatch = searchQuery && nodeMatchesSearch(n);

      ctx.save();
      ctx.globalAlpha = n.alpha;
      ctx.translate(n.x, n.y);

      if (n.kind === "fact") {
        // Restrained halo (~50% lower radius and alpha)
        const glowR = r * (1.75 + n.pulseGlow * 0.85 + (isFocused ? 0.55 : 0));
        const g = ctx.createRadialGradient(0, 0, r * 0.25, 0, 0, glowR);
        g.addColorStop(0, n.glow);
        g.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(0, 0, glowR, 0, Math.PI * 2);
        ctx.fill();

        if (n.isPostCall) {
          const pulse = reducedMotion ? 1 : 0.94 + 0.08 * Math.sin(now * 0.0024 + n.phase);
          ctx.beginPath();
          ctx.arc(0, 0, r * 1.42 * pulse, 0, Math.PI * 2);
          ctx.strokeStyle = "rgba(134, 239, 172, 0.3)";
          ctx.lineWidth = 0.9;
          ctx.stroke();
        }

        const sphere = ctx.createRadialGradient(-r * 0.3, -r * 0.3, r * 0.1, 0, 0, r);
        sphere.addColorStop(0, "rgba(255, 255, 255, 0.88)");
        sphere.addColorStop(0.55, n.color);
        sphere.addColorStop(1, "rgba(15, 20, 30, 0.9)");
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.fillStyle = sphere;
        ctx.fill();

        ctx.strokeStyle = isFocused || isMatch ? "#ffffff" : "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = isFocused ? 1.6 : 0.9;
        ctx.stroke();

        const showFactLabel = isFocused || isMatch || (focusNeighbors && focusNeighbors.has(n.id)) || cam.zoom >= 1.42;
        if (showFactLabel) {
          drawPillLabel(n.shortLabel, 0, r + 15, {
            font: `500 11.5px ${FONT_STACK}`,
            color: isFocused ? "#ffffff" : "#d9e1ec",
            bg: isFocused ? "rgba(14, 18, 28, 0.88)" : "rgba(11, 14, 22, 0.72)",
            border: isFocused ? "rgba(255, 255, 255, 0.36)" : "rgba(255, 255, 255, 0.12)",
            alpha: isFocused || isMatch ? 1 : Math.min(1, (cam.zoom - 1.25) * 2.5),
            padX: 8, padY: 3,
          });
        }
      } else {
        const isCore = n.kind === "core" || n.kind === "self";
        const haloR = r * (isCore ? 1.55 : 1.4) + n.pulseGlow * 12 + (isFocused ? 8 : 0);
        const halo = ctx.createRadialGradient(0, 0, r * 0.7, 0, 0, haloR);
        halo.addColorStop(0, isCore ? "rgba(255, 255, 255, 0.14)" : "rgba(203, 213, 225, 0.09)");
        halo.addColorStop(0.55, isCore ? "rgba(165, 180, 252, 0.06)" : "rgba(129, 140, 248, 0.03)");
        halo.addColorStop(1, "rgba(0, 0, 0, 0)");
        ctx.fillStyle = halo;
        ctx.beginPath();
        ctx.arc(0, 0, haloR, 0, Math.PI * 2);
        ctx.fill();

        // Thin selection / core ring only when needed
        if (isCore || isFocused) {
          ctx.save();
          if (!reducedMotion) ctx.rotate(now * (isCore ? 0.00018 : 0.00038));
          ctx.beginPath();
          ctx.setLineDash(isCore ? [8, 8] : [5, 5]);
          ctx.arc(0, 0, r + (isCore ? 8 : 6), 0, Math.PI * 2);
          ctx.strokeStyle = isSelected ? "rgba(255, 255, 255, 0.62)" : "rgba(255, 255, 255, 0.24)";
          ctx.lineWidth = isSelected ? 1.4 : 1;
          ctx.stroke();
          ctx.restore();
        }

        ctx.save();
        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.clip();

        if (n.imgReady && n.img) {
          const iw = n.img.naturalWidth || 1;
          const ih = n.img.naturalHeight || 1;
          const sc = Math.max((r * 2) / iw, (r * 2) / ih);
          ctx.drawImage(n.img, -iw * sc * 0.5, -ih * sc * 0.5, iw * sc, ih * sc);
          const vig = ctx.createRadialGradient(0, -r * 0.3, r * 0.3, 0, 0, r);
          vig.addColorStop(0, "rgba(255, 255, 255, 0.05)");
          vig.addColorStop(1, "rgba(5, 7, 12, 0.26)");
          ctx.fillStyle = vig;
          ctx.fillRect(-r, -r, r * 2, r * 2);
        } else {
          const fill = ctx.createLinearGradient(-r, -r, r, r);
          if (isCore) {
            fill.addColorStop(0, "rgba(255, 255, 255, 0.2)");
            fill.addColorStop(0.55, "rgba(30, 36, 52, 0.86)");
            fill.addColorStop(1, "rgba(10, 13, 20, 0.96)");
          } else {
            fill.addColorStop(0, "rgba(255, 255, 255, 0.14)");
            fill.addColorStop(0.55, "rgba(22, 26, 38, 0.9)");
            fill.addColorStop(1, "rgba(10, 12, 18, 0.96)");
          }
          ctx.fillStyle = fill;
          ctx.fillRect(-r, -r, r * 2, r * 2);

          if (n.kind === "core") {
            ctx.strokeStyle = "#ffffff";
            ctx.lineWidth = 2.1;
            ctx.lineCap = "round";
            ctx.beginPath();
            ctx.arc(0, -8.5, 3.2, 0, Math.PI * 2);
            ctx.moveTo(0, -5.3); ctx.lineTo(0, 10.5);
            ctx.moveTo(-5, -1); ctx.lineTo(5, -1);
            ctx.moveTo(-9.5, 2.2); ctx.arc(0, 2.2, 9.5, Math.PI, 0, true);
            ctx.stroke();
          } else {
            ctx.fillStyle = "#f4f6f9";
            ctx.font = `600 ${Math.round(r * 0.68)}px ${FONT_STACK}`;
            ctx.textAlign = "center";
            ctx.textBaseline = "middle";
            ctx.fillText(initials(n.label), 0, 1);
          }
        }

        const sheen = ctx.createLinearGradient(0, -r, 0, 0);
        sheen.addColorStop(0, "rgba(255, 255, 255, 0.24)");
        sheen.addColorStop(1, "rgba(255, 255, 255, 0)");
        ctx.fillStyle = sheen;
        ctx.beginPath();
        ctx.ellipse(0, -r * 0.45, r * 0.72, r * 0.42, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();

        ctx.beginPath();
        ctx.arc(0, 0, r, 0, Math.PI * 2);
        ctx.strokeStyle = isSelected || isMatch ? "#ffffff" : isFocused ? "rgba(255, 255, 255, 0.78)" : "rgba(255, 255, 255, 0.28)";
        ctx.lineWidth = isSelected ? 2.2 : isFocused ? 1.8 : 1.15;
        ctx.stroke();

        const textScale = cam.zoom < 0.85 ? Math.min(1.45, 0.85 / cam.zoom) : 1;
        const nameSize = (isCore ? 14.5 : 13.5) * textScale;
        ctx.font = `600 ${nameSize.toFixed(1)}px ${FONT_STACK}`;
        ctx.textAlign = "center";
        ctx.textBaseline = "top";
        ctx.shadowColor = "rgba(5, 6, 10, 0.72)";
        ctx.shadowBlur = 4;
        ctx.fillStyle = "#f4f6f9";
        ctx.fillText(n.label, 0, r + 8);

        if (n.sub && (cam.zoom >= 0.62 || isFocused)) {
          const subSize = 11 * Math.min(1.25, textScale);
          ctx.font = `500 ${subSize.toFixed(1)}px ${FONT_STACK}`;
          ctx.fillStyle = isFocused ? "#d8e0eb" : "#8f99aa";
          ctx.fillText(n.sub, 0, r + 8 + nameSize + 3);
        }
        ctx.shadowBlur = 0;
      }

      ctx.restore();
    }

    // Edge midpoint labels (minimalist pill on hover/select, quiet floating caption at rest)
    for (const lbl of edgeLabelsToDraw) {
      drawPillLabel(lbl.text, lbl.x, lbl.y, {
        font: `500 10.5px ${FONT_STACK}`,
        color: lbl.highlighted ? "#f4f6f9" : lbl.kind === "link" ? "#ddd6fe" : "#9aa4b4",
        bg: lbl.highlighted ? "rgba(10, 13, 20, 0.86)" : "rgba(7, 8, 12, 0.68)",
        border: lbl.highlighted ? "rgba(255, 255, 255, 0.24)" : "rgba(255, 255, 255, 0.08)",
        alpha: lbl.alpha,
        padX: 7, padY: 2.5,
      });
    }

    ctx.restore();
  }

  // ------------------------------------------------------- Main rAF loop
  let rafId = 0;
  let lastNow = performance.now();

  function tick(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - lastNow) / 1000));
    lastNow = now;
    stepSimulation(now, dt);
    renderFrame(now);
    rafId = requestAnimationFrame(tick);
  }

  const ro = new ResizeObserver(() => {
    resizeCanvas();
  });
  ro.observe(stage);
  resizeCanvas();
  replayBloom();
  rafId = requestAnimationFrame(tick);

  graphCleanup = () => {
    alive = false;
    cancelAnimationFrame(rafId);
    ro.disconnect();
    window.removeEventListener("keydown", onKeyDown);
    view.classList.remove("graph-mode");
  };
}
