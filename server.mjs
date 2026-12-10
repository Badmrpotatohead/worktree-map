#!/usr/bin/env node
import http from "node:http";
import crypto from "node:crypto";
import path from "node:path";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  watch,
} from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { spawn } from "node:child_process";
import {
  git,
  identify,
  snapshot,
  detail,
  recentCommits,
  commitPatch,
} from "./git.mjs";
import { discover, projectName } from "./discovery.mjs";
import { example } from "./fixture.mjs";
import { prepareReview, validOid } from "./review.mjs";

const args = process.argv.slice(2);
function option(name) {
  const i = args.indexOf(name);
  return i < 0 ? "" : args[i + 1];
}
if (args.includes("--help")) {
  console.log(
    "worktree-map [--repo PATH | --demo] [--workspace DIRECTORY] [--titles JSON_FILE] [--port PORT] [--open]",
  );
  process.exit(0);
}
const assetDir = fileURLToPath(new URL("./public/", import.meta.url));
const configDir = path.join(
  process.env.WORKTREE_MAP_HOME || path.join(homedir(), ".worktree-map"),
);
const configPath = path.join(configDir, "projects.json");
let projects = {};
try {
  projects = JSON.parse(readFileSync(configPath, "utf8"));
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
function save() {
  mkdirSync(configDir, { recursive: true });
  const file = configPath + "." + process.pid + ".tmp";
  writeFileSync(file, JSON.stringify(projects, null, 2), { mode: 0o600 });
  renameSync(file, configPath);
}
const repoSessions = new Map();
async function open(dir, demo = false) {
  if (typeof dir !== "string" || !dir.trim())
    throw new Error("Enter a repository path.");
  const location = path.resolve(dir.trim());
  const common = await identify(location);
  if (repoSessions.has(common)) return repoSessions.get(common);
  const settings = projects[common] || { titles: {}, overrides: {}, base: "" };
  const s = { common, cwd: common, settings, demo, last: null, pending: null };
  settings.root = location;
  repoSessions.set(common, s);
  return s;
}
function persist(s) {
  if (!s.demo) {
    projects[s.common] = s.settings;
    save();
  }
}
async function importTitles(s, data) {
  if (
    !data ||
    typeof data.repository !== "string" ||
    !path.isAbsolute(data.repository) ||
    (await identify(data.repository)) !== s.common
  )
    throw new Error(
      "Title file must identify this project by its absolute repository path.",
    );
  if (
    data.titles &&
    (typeof data.titles !== "object" || Array.isArray(data.titles))
  )
    throw new Error("Expected a titles object.");
  const entries = Object.entries(data.titles || {});
  const folders = Object.entries(data.worktrees || {});
  if (!entries.length && !folders.length)
    throw new Error("No titles supplied.");
  if (
    folders.some(
      ([k, v]) =>
        !path.isAbsolute(k) || typeof v !== "string" || v.length > 160,
    )
  )
    throw new Error(
      "Use absolute worktree paths and titles up to 160 characters.",
    );
  if (
    entries.some(
      ([k, v]) =>
        !k.startsWith("refs/heads/") || typeof v !== "string" || v.length > 160,
    )
  )
    throw new Error(
      "Use full refs/heads/ branch names and titles up to 160 characters.",
    );
  s.settings.titles = { ...s.settings.titles, ...Object.fromEntries(entries) };
  s.settings.folders = {
    ...s.settings.folders,
    ...Object.fromEntries(folders.map(([k, v]) => [path.resolve(k), v])),
  };
  persist(s);
}
const selectionPath = path.join(configDir, "last-project.json");
let lastReal = null;
try {
  lastReal = JSON.parse(readFileSync(selectionPath, "utf8"));
} catch (e) {
  if (e.code !== "ENOENT") throw e;
}
function remember(s) {
  if (s.demo) return;
  const record = { root: s.settings.root, common: s.common };
  if (lastReal?.root === record.root && lastReal.common === record.common)
    return;
  mkdirSync(configDir, { recursive: true });
  const tmp = selectionPath + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(record), { mode: 0o600 });
  renameSync(tmp, selectionPath);
  lastReal = record;
}
async function available() {
  const known = Object.values(projects)
    .map((p) => p.root)
    .filter(Boolean);
  let registered = "";
  try {
    registered = await git(
      process.cwd(),
      "config",
      "--global",
      "--path",
      "--get-all",
      "maintenance.repo",
    );
  } catch {}
  return discover(
    [
      option("--workspace"),
      homedir(),
      ...(path.resolve(process.cwd()) ===
      path.dirname(fileURLToPath(import.meta.url))
        ? []
        : [process.cwd()]),
      ...known.map((p) => path.dirname(p)),
      ...["Projects", "Developer", "source/repos", "Documents/GitHub"].map(
        (d) => path.join(homedir(), d),
      ),
    ],
    [...known, ...registered.trim().split(/\r?\n/).filter(Boolean)],
  );
}
let initial = null;
if (args.includes("--demo")) {
  const f = await example();
  initial = await open(f.root, true);
  initial.settings.titles = f.titles;
} else {
  if (option("--repo")) initial = await open(option("--repo"));
  else {
    const cwd = process.cwd();
    const launcher = path.dirname(fileURLToPath(import.meta.url));
    if (path.relative(launcher, cwd) !== "") {
      try {
        initial = await open(cwd);
      } catch {}
    }
    if (!initial && lastReal) {
      try {
        if ((await identify(lastReal.root)) === lastReal.common)
          initial = await open(lastReal.root);
      } catch {}
    }
    if (!initial) {
      const choices = await available();
      if (choices.length === 1) {
        try {
          initial = await open(choices[0].root);
        } catch {
          /* A moved or incomplete checkout leaves the picker available. */
        }
      }
    }
  }
}
if (option("--titles")) {
  if (!initial) throw new Error("Choose a repository with --repo.");
  await importTitles(
    initial,
    JSON.parse(readFileSync(option("--titles"), "utf8")),
  );
}
async function load(s) {
  if (!s.pending) {
    const base = s.settings.base;
    s.pending = snapshot(s.cwd, base)
      .then((data) => {
        if (!s.settings.base && data.base) {
          s.settings.base = data.base;
          persist(s);
        }
        s.last = data;
        return data;
      })
      .finally(() => (s.pending = null));
  }
  const data = await s.pending;
  return {
    ...data,
    name: s.demo ? data.name : await projectName(data.root),
    demo: s.demo,
    lastReview: s.settings.lastReview || null,
    lanes: data.lanes.map((l) => {
      const byRef = s.settings.titles[l.ref],
        byFolder = l.work && s.settings.folders?.[path.resolve(l.work.path)];
      const imported =
        byRef && byFolder && byRef !== byFolder ? "" : byRef || byFolder;
      return {
        ...l,
        pinned: !!s.settings.pinned?.includes(l.ref || l.id),
        muted: !!s.settings.muted?.includes(l.ref || l.id),
        title: s.settings.overrides[l.ref || l.id] || imported || l.name,
      };
    }),
  };
}
if (initial) {
  persist(initial);
  remember(initial);
}
const token = crypto.randomBytes(32).toString("hex");
let authority;
const assets = {
  "/": "index.html",
  "/app.js": "app.js",
  "/review.js": "review.js",
  "/style.css": "style.css",
  "/favicon.svg": "favicon.svg",
};
const server = http.createServer(async (req, res) => {
  function json(value, status = 200) {
    res.writeHead(status, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(value));
  }
  try {
    if (req.headers.host !== authority)
      return json({ error: "Local requests only." }, 403);
    const url = new URL(req.url, "http://" + authority);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'",
    );
    if (req.method === "GET" && url.pathname === "/events") {
      const s = repoSessions.get(url.searchParams.get("project"));
      if (!s || url.searchParams.get("token") !== token)
        return json({ error: "Invalid subscription." }, 403);
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-store",
      });
      res.write(": ready\n\n");
      let timer;
      const watchers = [];
      const changed = () => {
        clearTimeout(timer);
        timer = setTimeout(() => res.write("data: changed\n\n"), 250);
      };
      const dirs = new Set([
        s.common,
        path.join(s.common, "refs", "heads"),
        ...(s.last?.lanes || []).map((l) => l.work?.path).filter(Boolean),
      ]);
      for (const dir of dirs) {
        try {
          const w = watch(dir, changed);
          w.on("error", () => w.close());
          watchers.push(w);
        } catch {
          /* polling covers missing folders */
        }
      }
      req.on("close", () => {
        clearTimeout(timer);
        for (const w of watchers) w.close();
      });
      return;
    }
    if (req.method === "GET" && Object.hasOwn(assets, url.pathname)) {
      const file = assets[url.pathname];
      let raw = readFileSync(path.join(assetDir, file), "utf8");
      if (file === "index.html") raw = raw.replace("TOKEN_VALUE", token);
      const mime = {
        ".html": "text/html",
        ".css": "text/css",
        ".js": "text/javascript",
        ".svg": "image/svg+xml",
      };
      res.writeHead(200, {
        "Content-Type": mime[path.extname(file)] + "; charset=utf-8",
        "Cache-Control": "no-store",
      });
      return res.end(raw);
    }
    if (req.method !== "POST" || url.pathname !== "/api")
      return json({ error: "Unknown route." }, 404);
    if (
      req.headers["x-worktree-token"] !== token ||
      (req.headers.origin && req.headers.origin !== "http://" + authority)
    )
      return json({ error: "Invalid local request." }, 403);
    let body = "";
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 262144)
        return json({ error: "Request too large." }, 413);
    }
    const b = JSON.parse(body);
    if (b.action === "discover") return json(await available());
    if (b.action === "init")
      return json({
        project: initial?.common,
        projects: [
          ...new Set(
            [
              ...Object.values(projects).map((p) => p.root),
              ...Array.from(repoSessions.values(), (s) => s.settings.root),
            ].filter(Boolean),
          ),
        ],
      });
    if (b.action === "open") {
      const s = await open(b.path);
      const data = await load(s);
      persist(s);
      remember(s);
      initial = s;
      return json(data);
    }
    const s = repoSessions.get(b.project);
    if (!s) throw new Error("Open a repository first.");
    switch (b.action) {
      case "review":
        return json(
          await prepareReview(
            s.cwd,
            b.target,
            b.expected,
            s.settings.lastReview?.target,
          ),
        );
      case "recordReview": {
        if (b.build && !validOid(b.build))
          throw new Error("Use the full commit ID reported by the build.");
        if (b.build && b.build !== b.target)
          throw new Error("The running build reports a different commit.");
        const previous = s.settings.lastReview;
        if ((previous?.target || "") !== b.previous)
          throw new Error(
            "The last review changed. Prepare this review again.",
          );
        const result = await prepareReview(
          s.cwd,
          b.target,
          b.expected,
          previous?.target,
        );
        if (s.settings.lastReview !== previous)
          throw new Error(
            "Another review was recorded. Prepare this review again.",
          );
        s.settings.lastReview = {
          target: result.target,
          expected: result.checks.map((c) => c.oid),
          build: b.build || "",
        };
        persist(s);
        return json(s.settings.lastReview);
      }
      case "pin": {
        if (
          typeof b.value !== "boolean" ||
          !s.last?.lanes.some((l) => (l.ref || l.id) === b.key)
        )
          throw new Error("Choose an available branch.");
        const pins = new Set(s.settings.pinned || []);
        if (b.value) pins.add(b.key);
        else pins.delete(b.key);
        s.settings.pinned = [...pins];
        if (b.value)
          s.settings.muted = (s.settings.muted || []).filter(
            (key) => key !== b.key,
          );
        persist(s);
        break;
      }
      case "history":
        if (!s.last) await load(s);
        return json(await recentCommits(s.cwd, s.last, b.ref));
      case "commit":
        return json({ text: await commitPatch(s.cwd, b.oid) });
      case "snapshot":
        return json(await load(s));
      case "detail": {
        if (!s.last) await load(s);
        if (
          b.oid !== undefined &&
          (b.oid !== s.last.lanes.find((l) => l.id === b.id)?.oid ||
            b.base !== (s.last.baseOid || ""))
        )
          throw new Error("Revision changed. Reopen branch details.");
        return json({ text: await detail(s.cwd, s.last, b.id, b.type) });
      }
      case "mute": {
        if (
          typeof b.value !== "boolean" ||
          !s.last?.lanes.some((l) => !l.primary && (l.ref || l.id) === b.key)
        )
          throw new Error("Choose a branch or scratch checkout to mute.");
        const muted = new Set(s.settings.muted || []);
        if (b.value) muted.add(b.key);
        else muted.delete(b.key);
        s.settings.muted = [...muted];
        if (b.value)
          s.settings.pinned = (s.settings.pinned || []).filter(
            (key) => key !== b.key,
          );
        persist(s);
        break;
      }
      case "title":
        if (
          !s.last?.lanes.some((l) => (l.ref || l.id) === b.key) ||
          typeof b.value !== "string" ||
          b.value.length > 160
        )
          throw new Error("Invalid title.");
        s.settings.overrides[b.key] = b.value.trim();
        persist(s);
        break;
      case "import":
        await importTitles(s, b.data);
        break;
      case "base":
        if (!s.last?.refs.includes(b.ref) && b.ref !== "")
          throw new Error("Choose an available ref.");
        if (s.pending) await s.pending;
        s.settings.base = b.ref;
        persist(s);
        break;
      case "fetch": {
        const base = s.last?.base || "";
        const remotes = (await git(s.cwd, "remote"))
          .trim()
          .split(/\r?\n/)
          .filter(Boolean);
        const remote =
          remotes
            .sort((a, b) => b.length - a.length)
            .find((r) => base.startsWith("refs/remotes/" + r + "/")) ||
          (remotes.includes("origin") ? "origin" : remotes[0]);
        if (!remote) throw new Error("This project has no configured remote.");
        if (!s.fetching)
          s.fetching = git(
            s.cwd,
            "-c",
            "core.hooksPath=" + path.join(configDir, "disabled-hooks"),
            "fetch",
            "--no-tags",
            "--no-prune",
            "--refmap=",
            "--no-recurse-submodules",
            "--",
            remote,
            "+refs/heads/*:refs/remotes/" + remote + "/*",
          ).finally(() => (s.fetching = null));
        try {
          await s.fetching;
        } catch (e) {
          throw new Error("Fetch from " + remote + " failed: " + e.message);
        }
        if (s.pending) await s.pending;
        break;
      }
      default:
        throw new Error("Unknown action.");
    }
    return json(await load(s));
  } catch (e) {
    json({ error: e.message }, 400);
  }
});
server.listen(Number(option("--port") || 0), "127.0.0.1", () => {
  authority = "127.0.0.1:" + server.address().port;
  const url = "http://" + authority;
  console.log("Worktree Map  " + url);
  if (args.includes("--open")) {
    const cmd =
      process.platform === "win32"
        ? "rundll32"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open";
    spawn(
      cmd,
      process.platform === "win32"
        ? ["url.dll,FileProtocolHandler", url]
        : [url],
      { detached: true, stdio: "ignore", windowsHide: true },
    ).unref();
  }
});
