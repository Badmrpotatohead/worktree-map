const $ = (s) => document.querySelector(s);
const token = $("meta[name=token]").content;
const paths = {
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
  projects = [],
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
function baseLane(l) {
  return l.primary && l.oid === data.baseOid;
}
function mapMarkup() {
  const all = data.lanes;
  const ordered = [...all].sort(
    (a, b) =>
      Number(b.primary) - Number(a.primary) || a.name.localeCompare(b.name),
  );
  const filtered = ordered.filter((l) =>
    (l.title + " " + l.name + " " + (l.work?.path || ""))
      .toLowerCase()
      .includes(query.toLowerCase()),
  );
  if (query && !filtered.length)
    return '<div class="empty">No branches match “' + esc(query) + "”.</div>";
  const aligned = filtered.find(baseLane);
  const lines = [aligned || null, ...filtered.filter((l) => l !== aligned)];
  if (!data.base && !all.length)
    return '<div class="empty">This repository has no commits yet.</div>';
  const compact = matchMedia("(max-width:760px)").matches;
  const row = compact
    ? 73
    : Math.max(
        50,
        Math.min(
          68,
          Math.floor((innerHeight - 310) / Math.min(7, lines.length)),
        ),
      );
  const graph = compact ? "23%" : "34%";
  const width = Math.max(
    40,
    Math.round(($("#surface").clientWidth || 900) * (compact ? 0.23 : 0.34)),
  );
  const end = width - 12;
  const height = row * lines.length,
    mid = row / 2;
  const maxBehind = Math.max(1, ...all.map((l) => l.comparison?.behind || 0));
  const pos = (n) =>
    n === 0
      ? end
      : 12 + (end - 36) * (1 - Math.log1p(n) / Math.log1p(maxBehind));
  let svg = "",
    nodes = "";
  if (data.baseOid)
    svg += '<path d="M 8 ' + mid + " H " + end + '" stroke="#375b4e"/>';
  const rendered = lines.map((l, index) => {
    const y = mid + index * row;
    if (index && l) {
      const hue = color(l);
      const x = pos(l.comparison?.behind || 0);
      if (l.comparison?.fork) {
        const dx = x === end ? -8 : Math.min(10, (end - x) / 3);
        const route =
          "M " +
          x +
          " " +
          mid +
          " Q " +
          (x + dx) +
          " " +
          mid +
          " " +
          (x + dx) +
          " " +
          (mid + 14) +
          " V " +
          (y - 12) +
          " Q " +
          (x + dx) +
          " " +
          y +
          " " +
          Math.min(end, x + dx + 12) +
          " " +
          y +
          " H " +
          end;
        svg +=
          '<path d="' +
          route +
          '" stroke="#fbfcf8" stroke-width="5"/><path d="' +
          route +
          '" stroke="' +
          hue +
          '" ' +
          (l.comparison.ahead ? "" : 'stroke-dasharray="3 4"') +
          "/>";
        nodes +=
          '<circle cx="' +
          x +
          '" cy="' +
          mid +
          '" r="3.3" fill="#fbfcf8" stroke="' +
          hue +
          '"/>';
      }
      svg += l.comparison?.ahead
        ? '<circle cx="' +
          end +
          '" cy="' +
          y +
          '" r="5" fill="#fbfcf8" stroke="' +
          hue +
          '"/>'
        : '<rect x="' +
          (end - 4) +
          '" y="' +
          (y - 4) +
          '" width="8" height="8" rx="2" fill="#fbfcf8" stroke="' +
          hue +
          '"/>';
    }
    const title = l
      ? baseLane(l)
        ? l.name
        : l.title
      : ref(data.base) || "Comparison branch";
    const sub = l
      ? [
          baseLane(l) && l.ref !== data.base
            ? ref(data.base)
            : l.title !== l.name
              ? l.name
              : "",
          l.work ? "Worktree" : l.ref ? "Branch" : "Detached",
          !l.ref ? "Detached HEAD" : "",
        ]
          .filter(Boolean)
          .join(" · ")
      : "Integration ref";
    return (
      '<button class="maprow" title="' +
      esc(title) +
      '" ' +
      (l ? 'data-lane="' + esc(l.id) + '"' : 'data-action="settings"') +
      '><span class="spacer"></span><span class="maplabel"><span class="task">' +
      esc(title) +
      '</span><span class="rowmeta">' +
      (l?.work ? "<i>" + icon("folder") + "</i> " : "") +
      esc(sub) +
      '</span></span><span class="rowstate">' +
      (l
        ? label(l) + localLabel(l.work)
        : chip(
            data.baseOid
              ? "Comparison tip"
              : data.base
                ? "Ref unavailable"
                : "Choose ref",
            "",
            "target",
          )) +
      "</span></button>"
    );
  });
  if (data.baseOid)
    nodes +=
      '<circle cx="' +
      end +
      '" cy="' +
      mid +
      '" r="5.5" fill="#375b4e" stroke="#375b4e"/>';
  return (
    '<div class="map" style="--graph:' +
    graph +
    ";--row:" +
    row +
    'px"><svg class="lineart" viewBox="0 0 ' +
    width +
    " " +
    height +
    '" preserveAspectRatio="none" aria-label="Branch comparison schematic"><g fill="none" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    svg +
    nodes +
    "</g></svg>" +
    rendered.join("") +
    "</div>"
  );
}
function render() {
  const isMap = view === "map";
  for (const el of document.querySelectorAll("[data-view]")) {
    el.classList.toggle("active", el.dataset.view === view);
    el.setAttribute(
      "aria-current",
      el.dataset.view === view ? "page" : "false",
    );
  }
  $("#heading").textContent = $("#viewName").textContent = isMap
    ? "Branch map"
    : "Stashes";
  $("#sectionTitle").textContent = data ? data.name : "Local workspace";
  $("#panelTitle").textContent = isMap
    ? "Branch topology"
    : "Repository stashes";
  $("#panelIcon").innerHTML = icon(isMap ? "branch" : "stack");
  $(".search").hidden = !isMap || !data;
  if (!data) {
    $("#summary").innerHTML = "";
    $("#surface").innerHTML =
      '<div class="empty">Choose a local Git repository to see its branches and worktrees.<button class="button primary" data-action="open">Open repository</button></div>';
    return;
  }
  $("#projectName").textContent = $("#crumb").textContent = data.name;
  $("#stashCount").textContent = data.stashes.length;
  $("#baseButton").innerHTML =
    icon("target") + esc(ref(data.base) || "Choose ref");
  const stats = [
    [
      new Set(data.lanes.filter((l) => l.ref).map((l) => l.ref)).size,
      "branches",
      "branch",
    ],
    [data.lanes.filter((l) => l.work).length, "worktrees", "folder"],
    [
      new Set(
        data.lanes.filter((l) => l.comparison?.ahead).map((l) => l.ref || l.id),
      ).size,
      "branches outside " + (ref(data.base) || "base"),
      "outside",
    ],
  ];
  $("#summary").innerHTML =
    '<div class="metrics">' +
    stats
      .filter(([, , iconName]) => iconName !== "outside" || data.baseOid)
      .map(
        ([n, t, i]) =>
          '<span class="stat ' +
          (i === "outside" ? "out" : "") +
          '"><i>' +
          icon(i) +
          "</i><strong>" +
          n +
          "</strong>" +
          esc(t) +
          "</span>",
      )
      .join("") +
    "</div>";
  $("#surface").innerHTML = isMap
    ? mapMarkup()
    : data.stashes.length
      ? data.stashes
          .map(
            (s) =>
              '<button class="stashrow" data-stash="' +
              s.oid +
              '">' +
              icon("stack") +
              "<span>" +
              esc(s.message) +
              "</span><small>" +
              esc(s.ref) +
              "</small></button>",
          )
          .join("")
      : '<div class="empty">No stashes saved in this repository.</div>';
  const age = data.fetched
    ? Math.max(0, Math.floor((Date.now() - data.fetched) / 60000))
    : null;
  $("#footnote").innerHTML =
    '<span class="legend"><span>━━ Branch history</span><span>┄┄ Ref at existing commit</span></span><span>' +
    esc(
      age === null
        ? "No fetch recorded"
        : "Repository fetch · " +
            (age < 1
              ? "just now"
              : age < 60
                ? age + " min ago"
                : Math.floor(age / 60) + " h ago"),
    ) +
    "</span>";
}
function apply(d) {
  const focused = document.activeElement?.dataset.lane;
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
  if (focused && !drawer.open && !modal.open)
    [...document.querySelectorAll("[data-lane]")]
      .find((b) => b.dataset.lane === focused)
      ?.focus({ preventScroll: true });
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
function openModal() {
  showModal(
    "Open repository",
    '<form id="openForm"><label class="field">Repository or worktree folder<input required name="path" placeholder="Absolute folder path" autocomplete="off"></label><button class="button primary">Open repository</button></form>' +
      projects
        .map(
          (p) =>
            '<button class="recent" data-path="' +
            esc(p) +
            '">' +
            esc(p) +
            "</button>",
        )
        .join(""),
  );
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
    '</p></section><section class="detailsection"><h3>Worktree</h3><p class="path">' +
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
  const d = await api("open", { path: p });
  query = $("#search").value = "";
  modal.close();
  notice("");
  apply(d);
  projects = (await api("init")).projects;
}
async function click(e) {
  const b = e.target.closest("button");
  if (!b) return;
  if (b.dataset.view) {
    view = b.dataset.view;
    render();
    return;
  }
  if (b.dataset.lane) {
    laneDetails(b.dataset.lane);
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
  prior?.focus();
  selected = "";
});
window.addEventListener("resize", () => {
  if (data) render();
});
icons();
render();
try {
  const init = await api("init");
  projects = init.projects;
  project = init.project;
  if (project) apply(await api("snapshot"));
  else {
    live("Local");
    openModal();
  }
} catch (e) {
  fail(e);
}
setInterval(refresh, 4500);
document.addEventListener("visibilitychange", refresh);
