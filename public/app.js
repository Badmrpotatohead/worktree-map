const $ = (s) => document.querySelector(s);
const token = $("meta[name=token]").content;
const paths = {
  history: "M3 10a9 9 0 1 1 1 8M3 4v6h6m3-3v6l4 2",
  branch: "M6 5v14M6 14c0-5 11-1 11-9M4 3h4v4H4zM15 2h4v4h-4zM4 18h4v4H4z",
  repo: "M4 4h14v16H5a2 2 0 0 1 0-4h13M8 4v8",
  stack: "m3 8 9-5 9 5-9 5zM3 12l9 5 9-5M3 16l9 5 9-5",
  settings: "M3 6h8m4 0h6M3 12h2m4 0h12M3 18h11m4 0h3M11 3v6M6 9v6m9 0v6",
  chevron: "m7 10 5 5 5-5",
  refresh: "M20 9a8 8 0 0 0-14-3L3 9m0-6v6h6m-5 6a8 8 0 0 0 14 3l3-3m0 6v-6h-6",
  search: "M16 16l5 5M18 10a8 8 0 1 1-16 0 8 8 0 1 1 16 0",
  folder: "M3 7V5h6l3 3h9v12H3z",
  outside: "M6 18 18 6M9 6h9v9",
  check: "m4 12 5 5L20 6",
  file: "M5 3h9l5 5v13H5zM14 3v6h5",
  x: "m5 5 14 14M19 5 5 19",
  circle: "M18 12a6 6 0 1 1-12 0 6 6 0 1 1 12 0",
  alert: "m12 3 10 18H2zM12 8v5m0 3v1",
  target:
    "M20 12a8 8 0 1 1-16 0 8 8 0 1 1 16 0M14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  link: "m9 15 6-6M7 13l-1 1a3 3 0 0 0 4 4l3-3m-2-6 3-3a3 3 0 0 1 4 4l-2 2",
};
function icon(k) {
  return (
    '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="' +
    paths[k] +
    '"/></svg>'
  );
}
function icons() {
  document
    .querySelectorAll("[data-icon]")
    .forEach((i) => (i.innerHTML = icon(i.dataset.icon)));
}
function esc(s) {
  return String(s ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
}
function ref(s) {
  return (s || "").replace(/^refs\/(heads|remotes)\//, "");
}
let events = null,
  eventProject = "";
let project = "",
  data = null,
  view = "map",
  selected = "",
  query = "",
  generation = 0,
  loading = false,
  detailsVersion = 0,
  stale = false;
const drawer = $("#drawer"),
  modal = $("#modal");
async function api(action, extras = {}) {
  const r = await fetch("/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-worktree-token": token },
    body: JSON.stringify({ action, project, ...extras }),
  });
  const value = await r.json();
  if (!r.ok) throw new Error(value.error);
  return value;
}
function notice(message = "") {
  const n = $("#notice");
  n.textContent = message;
  n.hidden = !message;
}
function live(label, bad = false) {
  $("#live").textContent = label;
  $("#live").classList.toggle("stale", bad);
}
function chip(text, tone = "", symbol = "") {
  return (
    '<span class="chip ' +
    tone +
    '">' +
    (symbol ? "<i>" + icon(symbol) + "</i>" : "") +
    esc(text) +
    "</span>"
  );
}
function label(l) {
  if (!l.comparison) return chip(l.oid ? "No comparison" : "No commits");
  if (l.comparison.ahead)
    return chip(
      l.comparison.ahead +
        " " +
        (l.comparison.ahead === 1 ? "commit" : "commits") +
        " outside " +
        ref(data.base),
      "out",
      "outside",
    );
  return chip(
    l.primary && l.oid === data.baseOid ? "Aligned" : "Merged",
    "ok",
    "check",
  );
}
function localLabel(w) {
  if (!w) return "";
  if (w.error) return chip("Folder unavailable", "bad", "alert");
  const trouble = w.files.some(
    (f) => f.xy.includes("U") || ["AA", "DD"].includes(f.xy),
  );
  if (trouble)
    return chip("Conflicts · " + w.files.length + " files", "bad", "alert");
  return [
    w.operation ? chip(w.operation, "out") : "",
    w.files.length
      ? '<span class="filecount">' +
        w.files.length +
        " changed " +
        (w.files.length === 1 ? "file" : "files") +
        "</span>"
      : "",
  ].join(" ");
}
const hues = ["#7969b4", "#418895", "#a9784e", "#657eaf", "#ac657e", "#619071"];
const palette = new Map();
function color(l) {
  const key = JSON.stringify([project, l.ref || l.id]);
  if (palette.has(key)) return palette.get(key);
  const preferred =
    hues[
      Array.from(l.ref || l.id).reduce(
        (h, c) => (h * 31 + c.charCodeAt(0)) >>> 0,
        0,
      ) % hues.length
    ];
  const used = new Set(
    data.lanes.map((row) =>
      palette.get(JSON.stringify([project, row.ref || row.id])),
    ),
  );
  const assigned = used.has(preferred)
    ? hues.find((h) => !used.has(h)) || preferred
    : preferred;
  palette.set(key, assigned);
  return assigned;
}
let integratedOpen = false;
let selectedStash = "";
function needsAttention(lane) {
  const w = lane.work;
  return !!(
    w?.error ||
    w?.operation ||
    w?.files.some((f) => f.xy.includes("U") || ["AA", "DD"].includes(f.xy))
  );
}
// Cards take their natural height. Connectors are measured after layout so long
// labels, font changes and additional worktrees cannot move a card off its lane.
function branchCanvas(lanes, mainLane, hiddenCount) {
  function card(lane, main = false) {
    const c = lane?.comparison,
      count = main ? 0 : c?.ahead || 0;
    const tone = main
      ? "base"
      : needsAttention(lane)
        ? "attention"
        : count
          ? "outside"
          : lane.work?.files.length
            ? "dirty"
            : "integrated-card";
    const name = main ? ref(data.base) || "Comparison unavailable" : lane.title;
    const meta = main
      ? lane
        ? "Local " + lane.name
        : "Integration branch"
      : (lane.ref ? lane.name : "Detached HEAD") +
        (c && !c.fork ? " · Separate history" : "");
    const inspectFiles = lane?.work?.files.length && c?.ahead === 0;
    const anchor = main ? "" : c?.fork || "";
    return `<div class="maplane" style="--dots:${Math.min(12, count)}">
      <button class="tiplabel ${tone}" data-fork="${esc(anchor)}" data-count="${count}" style="--route:${main ? "#20483d" : color(lane)}"
       ${lane ? 'data-lane="' + esc(lane.id) + '"' : 'data-action="settings"'} ${inspectFiles ? "data-files" : ""}>
       <span class="cardglyph">${icon(main ? "target" : lane.work ? "folder" : "branch")}</span>
       <span class="cardbody"><strong class="task">${esc(name)}</strong><span class="tipmeta">${esc(meta)}</span>
       <span class="tipstatus">${lane ? label(lane) + localLabel(lane.work) : chip(data.baseOid ? "Comparison tip" : "Unavailable")}</span></span>
       <span class="inspect">${inspectFiles ? "Inspect files" : "Inspect"} ↗</span></button></div>`;
  }
  const toggle = hiddenCount
    ? `<button class="foldtoggle" data-action="integrated" aria-expanded="${integratedOpen}">${integratedOpen ? "Hide" : "Show"} integrated · ${hiddenCount}</button>`
    : "";
  return `<section class="atlas"><header class="atlashead"><strong>${icon("branch")}Branch topology</strong>${toggle}</header>
    <div class="canvas"><svg class="routes" aria-hidden="true"></svg>${card(mainLane, true)}${lanes.map((l) => card(l)).join("")}</div>
    <footer class="mapkey"><span>● Branch-only commit</span><span>┄ Integrated ref</span><span>Schematic spacing</span></footer></section>`;
}
function drawRoutes() {
  const canvas = $(".canvas");
  if (!canvas) return;
  const rect = canvas.getBoundingClientRect();
  const spine = rect.width < 550 ? 16 : 42;
  const cards = [...canvas.querySelectorAll(".tiplabel")].map((el) => {
    const r = el.getBoundingClientRect();
    return {
      x: r.left - rect.left,
      y: r.top - rect.top + r.height / 2,
      fork: el.dataset.fork,
      count: Number(el.dataset.count),
      color: el.style.getPropertyValue("--route"),
    };
  });
  const [main, ...lanes] = cards,
    forks = new Map();
  if (data.baseOid) forks.set(data.baseOid, main.y);
  const paths = [],
    pins = [];
  if (data.baseOid) {
    paths.push(
      `<path class="trunk" d="M ${spine} ${main.y} V ${cards.at(-1).y}"/><path class="rootlink" d="M ${spine} ${main.y} H ${main.x}"/>`,
    );
    pins.push(`<circle class="mainpin" cx="${spine}" cy="${main.y}" r="8"/>`);
  }
  for (const p of lanes) {
    const end = p.x - 2,
      bend = Math.min(25, (end - spine) * 0.28);
    if (p.fork) {
      if (!forks.has(p.fork)) forks.set(p.fork, p.y - 30);
      const y = forks.get(p.fork);
      const route = `M ${spine} ${y} Q ${spine + bend} ${y} ${spine + bend} ${y + 15} V ${p.y - 14} Q ${spine + bend} ${p.y} ${spine + bend + 13} ${p.y} H ${end}`;
      paths.push(
        `<path class="routeground" d="${route}"/><path class="route ${p.count ? "" : "refleader"}" stroke="${p.color}" d="${route}"/>`,
      );
      if (y !== main.y)
        pins.push(
          `<circle class="junction" cx="${spine}" cy="${y}" r="4" stroke="${p.color}"/>`,
        );
    }
    const n = Math.min(p.count, 12),
      start = spine + bend + 14;
    for (let i = 1; i <= n; i++)
      pins.push(
        `<circle class="commitdot" cx="${start + (i * (end - start)) / (n + 1)}" cy="${p.y}" r="${rect.width < 550 ? 2.4 : 4}" fill="${p.color}"/>`,
      );
    if (p.count > n)
      pins.push(
        `<text class="overflowdots" x="${end - 28}" y="${p.y - 10}">+${p.count - n}</text>`,
      );
    pins.push(
      `<circle class="tipring" cx="${end}" cy="${p.y}" r="4" stroke="${p.color}"/>`,
    );
  }
  canvas.querySelector("svg").innerHTML = paths.join("") + pins.join("");
}
function stashCard(s) {
  return (
    '<button class="stashrow" data-stash="' +
    esc(s.oid) +
    '"><span class="refmeta">' +
    icon("stack") +
    esc(s.ref) +
    "</span><strong>" +
    esc(s.message) +
    '</strong><span class="inspect">Inspect stash ↗</span></button>'
  );
}
function section(title, items, content, tone = "") {
  return (
    '<section class="group ' +
    tone +
    '"><h2>' +
    esc(title) +
    ' <span class="count">' +
    items.length +
    "</span></h2>" +
    content +
    "</section>"
  );
}
function mapMarkup() {
  const matches = (l) =>
    (l.title + " " + l.name + " " + (l.work?.path || ""))
      .toLowerCase()
      .includes(query.toLowerCase());
  const visible = data.lanes
    .filter(matches)
    .sort(
      (a, b) =>
        (b.comparison?.ahead || 0) - (a.comparison?.ahead || 0) ||
        a.name.localeCompare(b.name) ||
        a.id.localeCompare(b.id),
    );
  if (query && !visible.length)
    return '<p class="empty">No branches match “' + esc(query) + "”.</p>";
  const mainLane = data.lanes.find(
    (l) => l.primary && l.oid && l.oid === data.baseOid,
  );
  const others = visible.filter((l) => l !== mainLane);
  const clean = (l) =>
    l.comparison?.ahead === 0 && !needsAttention(l) && !l.work?.files.length;
  const integrated = others.filter(clean);
  const drawn = others
    .filter((l) => !clean(l) || query || integratedOpen)
    .sort(
      (a, b) =>
        Number(needsAttention(b)) - Number(needsAttention(a)) ||
        (b.comparison?.ahead || 0) - (a.comparison?.ahead || 0) ||
        a.name.localeCompare(b.name),
    );
  const stash = data.stashes;
  const shelf =
    !query && stash.length
      ? section(
          "Saved stashes",
          stash,
          stash.slice(0, 2).map(stashCard).join("") +
            (stash.length > 2
              ? '<button class="more" data-view="stashes">View all stashes →</button>'
              : ""),
          "saved",
        )
      : "";
  const atlas = branchCanvas(drawn, mainLane, query ? 0 : integrated.length);
  return shelf
    ? '<div class="mapworkspace">' + atlas + shelf + "</div>"
    : atlas;
}
let historyRef = "",
  historyKey = "",
  historyRows = [],
  selectedCommit = "";
function elapsed(epoch) {
  const mins = Math.max(0, Math.floor((Date.now() / 1000 - epoch) / 60));
  return mins < 1
    ? "Just now"
    : mins < 60
      ? mins + "m ago"
      : mins < 1440
        ? Math.floor(mins / 60) + "h ago"
        : Math.floor(mins / 1440) + "d ago";
}
async function renderHistory() {
  if (!data.refs.includes(historyRef)) historyRef = "";
  const key = JSON.stringify([
    project,
    historyRef,
    data.refTips,
    data.lanes.filter((l) => !l.ref).map((l) => l.oid),
  ]);
  if (key === historyKey && $("#commitList")) return;
  historyKey = key;
  const focused = document.activeElement?.dataset.commit,
    filterFocused = document.activeElement?.id === "historyRef";
  $("#surface").innerHTML =
    '<section class="group history"><header class="atlashead"><strong>' +
    icon("history") +
    'Recent commits <span class="count">Latest 100</span></strong><label>Branch <select id="historyRef"><option value="">All branches &amp; worktrees</option>' +
    data.refs
      .map(
        (r) =>
          '<option value="' +
          esc(r) +
          '" ' +
          (historyRef === r ? "selected" : "") +
          ">" +
          esc(ref(r)) +
          "</option>",
      )
      .join("") +
    '</select></label></header><div id="commitList" aria-live="polite">Loading history…</div></section>';
  if (filterFocused) $("#historyRef").focus();
  try {
    const rows = await api("history", { ref: historyRef });
    if (view !== "history" || key !== historyKey) return;
    historyRows = rows;
    $("#commitList").innerHTML = rows.length
      ? rows
          .map(
            (c) =>
              `<button class="commitrow" data-commit="${esc(c.oid)}"><code>${esc(c.oid.slice(0, 8))}</code><span><strong>${esc(c.subject || "(No subject)")}</strong><span class="commitmeta">${esc(c.author)}${c.refs.map((r) => " <em>" + esc(r) + "</em>").join("")}</span></span><small>${elapsed(c.epoch)}</small></button>`,
          )
          .join("")
      : '<p class="quiet">No commits in this history yet.</p>';
    if (focused)
      document
        .querySelector('[data-commit="' + CSS.escape(focused) + '"]')
        ?.focus({ preventScroll: true });
  } catch (e) {
    if (key === historyKey && view === "history") {
      $("#commitList").textContent = e.message;
      historyKey = "";
    }
  }
}
async function openCommit(oid) {
  const c = historyRows.find((r) => r.oid === oid);
  if (!c) return;
  selectedCommit = oid;
  const v = ++detailsVersion;
  $("#drawerType").textContent = "COMMIT DETAILS";
  $("#drawerBody").innerHTML =
    '<h2 class="detailtitle">' +
    esc(c.subject || "(No subject)") +
    '</h2><div class="ref">' +
    esc(c.author) +
    " · " +
    esc(oid) +
    '</div><section class="detailsection"><h3>' +
    (c.merge ? "Changes from first parent" : "Changes") +
    '</h3><div id="commitPatch">Loading diff…</div></section>';
  drawer.showModal();
  try {
    const { text } = await api("commit", { oid });
    if (v === detailsVersion) $("#commitPatch").innerHTML = patchPreview(text);
  } catch (e) {
    if (v === detailsVersion) $("#commitPatch").textContent = e.message;
  }
}
function render() {
  const isMap = view === "map";
  for (const el of document.querySelectorAll("nav [data-view]")) {
    el.classList.toggle("active", el.dataset.view === view);
    el.setAttribute(
      "aria-current",
      el.dataset.view === view ? "page" : "false",
    );
  }
  $("#heading").textContent = isMap
    ? "Branch map"
    : view === "history"
      ? "History"
      : "Stashes";
  if (view !== "history") historyKey = "";
  $("#sectionTitle").textContent = data?.name || "Local workspace";
  $(".search").hidden = !isMap || !data;
  if (!data) {
    $("#surface").innerHTML =
      '<div class="empty">Choose a local Git repository to see its branches and worktrees.<button class="button primary" data-action="open">Open repository</button></div>';
    return;
  }
  $("#projectName").textContent = data.name;
  $("#stashCount").textContent = data.stashes.length;
  $("#baseButton").innerHTML =
    icon("target") +
    "<span>Comparing with <strong>" +
    esc(ref(data.base) || "Choose ref") +
    "</strong></span>" +
    icon("chevron");
  if (!data.baseOid && data.base)
    $("#baseButton").insertAdjacentHTML(
      "beforeend",
      chip("Unavailable", "bad"),
    );
  const outstanding = new Set(
    data.lanes.filter((l) => l.comparison?.ahead).map((l) => l.ref || l.id),
  ).size;
  const primary = data.lanes.find((l) => l.primary);
  const counts = data.baseOid
    ? outstanding +
      " " +
      (outstanding === 1 ? "branch" : "branches") +
      " outside"
    : "Comparison unavailable";
  const aligned = primary?.oid && primary.oid === data.baseOid;
  $("#summary").textContent = [
    counts,
    aligned && primary.ref !== data.base
      ? "Local " + primary.name + " aligned"
      : "",
  ]
    .filter(Boolean)
    .join(" · ");
  $("#baseButton").hidden = !isMap;
  $("#summary").hidden = !isMap;
  if (view === "history") void renderHistory();
  else
    $("#surface").innerHTML = isMap
      ? mapMarkup()
      : section(
          "Repository stashes",
          data.stashes,
          data.stashes.map(stashCard).join("") ||
            '<p class="quiet">No stashes saved.</p>',
        );
  if (isMap) drawRoutes();
  const age = data.fetched
    ? Math.max(0, Math.floor((Date.now() - data.fetched) / 60000))
    : null;
  $("#footnote").textContent =
    age === null
      ? "No fetch recorded"
      : "Repository fetch · " +
        (age < 1
          ? "just now"
          : age < 60
            ? age + " min ago"
            : Math.floor(age / 60) + " h ago");
}
function apply(d) {
  const focused = document.activeElement;
  const focusKey = focused?.dataset.stash || focused?.dataset.lane;
  const focusSelector = focused?.dataset.stash ? "[data-stash]" : "[data-lane]";
  const summaryFocused = focused?.matches(".foldtoggle");
  if (project !== d.common) {
    integratedOpen = false;
    historyRef = "";
    query = $("#search").value = "";
  }
  project = d.common;
  data = d;
  stale = false;
  live(d.demo ? "Example · live" : "Live");
  render();
  if (eventProject !== project) {
    events?.close();
    events = new EventSource(
      "/events?" + new URLSearchParams({ project, token }),
    );
    events.onmessage = refresh;
    eventProject = project;
  }
  if (!drawer.open && !modal.open) {
    const next = summaryFocused
      ? $(".foldtoggle")
      : focusKey &&
        [...document.querySelectorAll(focusSelector)].find(
          (b) => (b.dataset.stash || b.dataset.lane) === focusKey,
        );
    if (next) {
      const disclosure = next.closest("details");
      if (disclosure && !summaryFocused) disclosure.open = true;
      next.focus({ preventScroll: true });
    }
  }
}
function fail(e) {
  notice(e.message);
  stale = true;
  live("Stale", true);
}
async function refresh() {
  if (!project || loading || document.hidden) return;
  const version = generation;
  loading = true;
  try {
    const d = await api("snapshot");
    if (version === generation) {
      const changed = JSON.stringify(d) !== JSON.stringify(data);
      if (changed || stale) {
        if (stale) notice("");
        const before = data?.lanes.find((l) => l.id === selected);
        const after = d.lanes.find((l) => l.id === selected);
        const moved =
          drawer.open &&
          selected &&
          (JSON.stringify(before) !== JSON.stringify(after) ||
            data.baseOid !== d.baseOid);
        apply(d);
        if (moved && !$("#reloadDetails"))
          $("#drawerBody").insertAdjacentHTML(
            "afterbegin",
            '<button id="reloadDetails" class="button" data-action="reloadDetails">Branch changed · reload details</button>',
          );
      }
    }
  } catch (e) {
    if (version === generation) fail(e);
  } finally {
    loading = false;
  }
}
function showModal(title, html) {
  $("#modalTitle").textContent = title;
  $("#modalBody").innerHTML =
    html + '<p id="modalError" class="error" role="alert"></p>';
  if (!modal.open) modal.showModal();
}
async function openModal() {
  showModal(
    "Switch repository",
    '<label class="field">Find a Git repository<input type="search" id="repoQuery" placeholder="Search by name or folder…" autocomplete="off"></label><div id="repoChoices" aria-live="polite">Finding local repositories…</div><details class="pathfallback"><summary>Open another folder</summary><form id="openForm"><label class="field">Repository path<input required name="path"></label><button class="button primary">Open folder</button></form></details>',
  );
  const list = $("#repoChoices"),
    input = $("#repoQuery");
  input.focus();
  try {
    const choices = await api("discover");
    function filter() {
      const q = input.value.toLowerCase();
      const matches = choices.filter((p) =>
        (p.name + " " + p.root).toLowerCase().includes(q),
      );
      list.innerHTML =
        matches
          .map(
            (p) =>
              '<button class="repochoice" data-path="' +
              esc(p.root) +
              '">' +
              icon("repo") +
              "<span><strong>" +
              esc(p.name) +
              "</strong><small>" +
              esc(p.root) +
              "</small></span></button>",
          )
          .join("") || '<p class="quiet">No matching local repositories.</p>';
    }
    input.oninput = filter;
    filter();
  } catch (e) {
    list.textContent = e.message;
  }
}
function settings() {
  if (!data) return openModal();
  showModal(
    "Project settings",
    '<p class="path">' +
      esc(data.root) +
      '</p><form id="baseForm"><label class="field">Integration branch<select name="ref">' +
      data.refs
        .map(
          (r) =>
            '<option value="' +
            esc(r) +
            '" ' +
            (r === data.base ? "selected" : "") +
            ">" +
            esc(r) +
            "</option>",
        )
        .join("") +
      '</select></label><button class="button primary">Apply comparison</button></form><div class="detailsection"><h3>Agent task titles</h3><p>Import a repository-scoped JSON file to label branches and worktrees.</p><label class="field">Title file<input id="importFile" type="file" accept=".json,application/json"></label></div>',
  );
}
function laneDetails(id) {
  selected = id;
  detailsVersion++;
  const l = data.lanes.find((x) => x.id === id);
  $("#drawerType").textContent = "BRANCH DETAILS";
  if (!l) {
    $("#drawerBody").innerHTML =
      "<p>This branch or worktree changed. Reopen it from the map.</p>";
    return;
  }
  const w = l.work,
    c = l.comparison;
  $("#drawerBody").innerHTML =
    '<h2 class="detailtitle">' +
    esc(l.title) +
    '</h2><div class="ref">' +
    esc(l.ref || "Detached HEAD") +
    " · " +
    esc(l.oid?.slice(0, 9) || "unborn") +
    "</div>" +
    label(l) +
    '<section class="detailsection"><h3>Compared with ' +
    esc(ref(data.base) || "unavailable ref") +
    "</h3>" +
    (c
      ? '<div class="counts"><div><b>' +
        c.ahead +
        "</b><span>branch-only commits</span></div><div><b>" +
        c.behind +
        "</b><span>integration-only commits</span></div></div>"
      : "<p>Comparison unavailable.</p>") +
    '<p class="hint">Counts compare commit history. Rewritten commits can contain the same changes.</p></section><section class="detailsection"><h3>Remote sync</h3><p>' +
    esc(
      l.upstream
        ? ref(l.upstream) +
            " · " +
            (l.sync
              ? l.sync.ahead + " ahead / " + l.sync.behind + " behind"
              : "upstream unavailable")
        : "No upstream configured",
    ) +
    '</p></section><section class="detailsection" id="worktreeSection" tabindex="-1"><h3>Worktree</h3><p class="path">' +
    esc(w?.path || "Branch has no checked-out folder.") +
    "</p>" +
    (w
      ? "<p>" +
        esc(
          w.error ||
            [
              w.operation,
              w.locked ? "Locked" : "",
              w.files.length
                ? w.files.length + " changed files"
                : "Clean working copy",
            ]
              .filter(Boolean)
              .join(" · "),
        ) +
        "</p>" +
        w.files
          .map(
            (f) =>
              '<div class="file"><code>' +
              esc(f.xy) +
              "</code>" +
              esc(f.path) +
              "</div>",
          )
          .join("")
      : "") +
    '</section><section class="detailsection"><h3>Inspect changes</h3><div class="actions">' +
    ["branch", "commits", ...(w ? ["staged", "unstaged"] : [])]
      .map(
        (t) =>
          '<button class="button" data-detail="' +
          t +
          '">' +
          {
            branch: "Branch diff",
            commits: "Commits",
            staged: "Staged",
            unstaged: "Unstaged",
          }[t] +
          "</button>",
      )
      .join("") +
    '</div><div id="preview" aria-live="polite"></div></section><form id="renameForm" class="detailsection"><label class="field">Display title<input name="title" maxlength="160" value="' +
    esc(l.title) +
    '"></label><button class="button">Save title</button></form>';
  $("#drawerBody").dataset.oid = l.oid;
  $("#drawerBody").dataset.base = data.baseOid || "";
  if (!drawer.open) drawer.showModal();
}
function patchPreview(patch) {
  if (!patch) return '<p class="hint">No changes in this view.</p>';
  const chunks = patch.split(/^(?=diff --git )/m).filter(Boolean);
  return chunks
    .map((chunk, index) => {
      const header = chunk.split("\n", 1)[0];
      const lines = chunk.split("\n").map((line) => {
        const tone = line.startsWith("@@")
          ? "hunk"
          : line.startsWith("+")
            ? "added"
            : line.startsWith("-")
              ? "removed"
              : "";
        return '<span class="' + tone + '">' + esc(line) + "</span>";
      });
      return (
        '<details class="patch" ' +
        (index === 0 ? "open" : "") +
        "><summary>" +
        esc(header.replace(/^diff --git /, "")) +
        "</summary><pre>" +
        lines.join("\n") +
        "</pre></details>"
      );
    })
    .join("");
}
async function inspect(type) {
  const v = ++detailsVersion,
    id = selected;
  document
    .querySelectorAll("[data-detail]")
    .forEach((b) => b.classList.toggle("selected", b.dataset.detail === type));
  $("#preview").textContent = "Loading…";
  try {
    const { text } = await api("detail", {
      id,
      type,
      oid: $("#drawerBody").dataset.oid,
      base: $("#drawerBody").dataset.base,
    });
    if (v === detailsVersion)
      $("#preview").innerHTML =
        type === "commits"
          ? "<pre>" + esc(text || "No branch-only commits.") + "</pre>"
          : patchPreview(text);
  } catch (e) {
    if (v === detailsVersion) $("#preview").textContent = e.message;
  }
}
async function openPath(p) {
  generation++;
  const form = $("#modalBody");
  if (form.inert) return;
  form.inert = true;
  $("#modalTitle").textContent = "Reading Git worktrees…";
  let d;
  try {
    d = await api("open", { path: p });
  } finally {
    form.inert = false;
    $("#modalTitle").textContent = "Switch repository";
  }
  query = $("#search").value = "";
  modal.close();
  notice("");
  apply(d);
}
async function click(e) {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.view) {
    view = b.dataset.view;
    render();
    return;
  }
  if (b.dataset.commit) {
    await openCommit(b.dataset.commit);
    return;
  }
  if (b.dataset.lane) {
    laneDetails(b.dataset.lane);
    if (b.hasAttribute("data-files")) $("#worktreeSection")?.focus();
    return;
  }
  if (b.dataset.detail) {
    await inspect(b.dataset.detail);
    return;
  }
  if (b.dataset.path) {
    await openPath(b.dataset.path);
    return;
  }
  if (b.dataset.stash) {
    selected = "";
    selectedStash = b.dataset.stash;
    const v = ++detailsVersion;
    $("#drawerType").textContent = "STASH DETAILS";
    $("#drawerBody").innerHTML =
      '<h2 class="detailtitle">' +
      esc(data.stashes.find((s) => s.oid === b.dataset.stash).message) +
      "</h2><pre>Loading…</pre>";
    drawer.showModal();
    const { text } = await api("detail", {
      type: "stash",
      id: b.dataset.stash,
    });
    if (v === detailsVersion)
      $("#drawerBody pre").textContent = text || "No changed paths.";
    return;
  }
  if (b.id === "projectButton" || b.dataset.action === "open")
    return openModal();
  switch (b.dataset.action) {
    case "reloadDetails":
      laneDetails(selected);
      break;
    case "integrated":
      integratedOpen = !integratedOpen;
      render();
      $(".foldtoggle")?.focus();
      break;
    case "settings":
      settings();
      break;
    case "close":
      drawer.close();
      break;
    case "closeModal":
      modal.close();
      break;
    case "fetch":
      if (!data) return openModal();
      b.disabled = true;
      generation++;
      try {
        apply(await api("fetch"));
        notice("Fetch complete.");
      } finally {
        b.disabled = false;
      }
      break;
  }
}
function report(e) {
  if (modal.open) $("#modalError").textContent = e.message;
  else notice(e.message);
}
document.addEventListener("click", (e) => click(e).catch(report));
document.addEventListener("submit", async (e) => {
  e.preventDefault();
  const values = new FormData(e.target);
  generation++;
  try {
    if (e.target.id === "openForm") await openPath(values.get("path"));
    if (e.target.id === "baseForm") {
      apply(await api("base", { ref: values.get("ref") }));
      modal.close();
      notice("");
    }
    if (e.target.id === "renameForm") {
      const l = data.lanes.find((x) => x.id === selected);
      apply(
        await api("title", { key: l.ref || l.id, value: values.get("title") }),
      );
      laneDetails(selected);
    }
  } catch (err) {
    report(err);
  }
});
document.addEventListener("change", async (e) => {
  if (e.target.id === "historyRef") {
    historyRef = e.target.value;
    await renderHistory();
    return;
  }
  if (e.target.id === "importFile" && e.target.files[0])
    try {
      const file = e.target.files[0];
      if (file.size > 200000) throw new Error("Choose a smaller title file.");
      generation++;
      apply(await api("import", { data: JSON.parse(await file.text()) }));
      modal.close();
      notice("Task titles imported.");
    } catch (err) {
      report(err);
    }
});
$("#search").oninput = (e) => {
  query = e.target.value;
  render();
};
document.addEventListener("keydown", (e) => {
  if (
    e.key === "/" &&
    !drawer.open &&
    !modal.open &&
    !["INPUT", "SELECT"].includes(document.activeElement.tagName)
  ) {
    e.preventDefault();
    $("#search").focus();
  }
});
drawer.addEventListener("close", () => {
  detailsVersion++;
  const prior = [...document.querySelectorAll("[data-lane]")].find(
    (b) => b.dataset.lane === selected,
  );
  const target = selectedStash
    ? [...document.querySelectorAll("[data-stash]")].find(
        (b) => b.dataset.stash === selectedStash,
      )
    : prior;
  if (target) {
    const disclose = target.closest("details");
    if (disclose) disclose.open = true;
    target.focus();
  }
  if (selectedCommit)
    document
      .querySelector('[data-commit="' + CSS.escape(selectedCommit) + '"]')
      ?.focus();
  selectedCommit = "";
  selectedStash = "";
  selected = "";
});

new ResizeObserver(drawRoutes).observe($("#surface"));
icons();
render();
try {
  const init = await api("init");
  project = init.project;
  if (project) {
    $("#surface").innerHTML =
      '<p class="quiet" role="status">Reading branches and worktrees…</p>';
    apply(await api("snapshot"));
  } else {
    live("Local");
    openModal();
  }
} catch (e) {
  fail(e);
}
setInterval(refresh, 4500);
document.addEventListener("visibilitychange", refresh);
