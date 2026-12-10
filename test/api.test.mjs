import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { git } from "../git.mjs";

let temp, root, remote, server, url, token, project;
async function call(action, params = {}) {
  const res = await fetch(url + "/api", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-worktree-token": token },
    body: JSON.stringify({ action, project, ...params }),
  });
  return { status: res.status, data: await res.json() };
}
before(async () => {
  temp = await mkdtemp(path.join(tmpdir(), "worktree-map-api-"));
  root = path.join(temp, "repo");
  remote = path.join(temp, "origin.git");
  await mkdir(root);
  await git(root, "init", "-b", "main");
  await git(root, "config", "user.name", "Test");
  await git(root, "config", "user.email", "test@localhost");
  await git(root, "config", "commit.gpgSign", "false");
  await git(root, "config", "core.hooksPath", path.join(temp, "no-hooks"));
  await writeFile(path.join(root, "board.txt"), "one");
  await git(root, "add", "board.txt");
  await git(root, "commit", "-qm", "board");
  await git(root, "init", "--bare", "-b", "main", remote);
  await git(root, "remote", "add", "origin", remote);
  await git(root, "push", "-u", "origin", "main");
  server = spawn(
    process.execPath,
    [fileURLToPath(new URL("../server.mjs", import.meta.url)), "--repo", root],
    {
      env: { ...process.env, WORKTREE_MAP_HOME: path.join(temp, "settings") },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const [chunk] = await once(server.stdout, "data");
  url = chunk.toString().trim().split(/\s+/).pop();
  token = (await (await fetch(url)).text()).match(
    /name="token" content="([^"]+)"/,
  )[1];
  project = (await call("init")).data.project;
});
after(async () => {
  if (server && server.exitCode === null) {
    const exited = once(server, "exit");
    server.kill();
    await exited;
  }
  if (temp) await rm(temp, { recursive: true, force: true, maxRetries: 3 });
});
test("title metadata stays within its repo and manual overrides win", async () => {
  const apply = async (data) => (await call("import", { data })).data;
  let snap = await apply({
    repository: root,
    titles: { "refs/heads/main": "Board task" },
  });
  assert.equal(snap.lanes[0].title, "Board task");
  snap = await apply({
    repository: root,
    worktrees: { [root]: "Different task" },
  });
  assert.equal(snap.lanes[0].title, "main");
  assert.equal(
    (await call("title", { key: "refs/heads/main", value: "My name" })).data
      .lanes[0].title,
    "My name",
  );
  assert.equal(
    (
      await call("import", {
        data: {
          repository: remote,
          titles: { "refs/heads/main": "Wrong project" },
        },
      })
    ).status,
    400,
  );
});
test("map mute is reversible and leaves the branch tip intact", async () => {
  await git(root, "branch", "scratch-mute");
  const key = "refs/heads/scratch-mute";
  const before = (await call("snapshot")).data.lanes.find((l) => l.ref === key);
  for (const value of [true, false]) {
    const result = await call("mute", { key, value });
    assert.equal(result.status, 200);
    const after = result.data.lanes.find((l) => l.ref === key);
    assert.equal(after.muted, value);
    assert.equal(after.oid, before.oid);
  }
});
test("explicit fetch does not apply a configured refspec writing to local branches", async () => {
  await git(
    root,
    "config",
    "remote.origin.fetch",
    "+refs/heads/main:refs/heads/unwanted",
  );
  assert.equal((await call("fetch")).status, 200);
  assert.equal((await git(root, "branch", "--list", "unwanted")).trim(), "");
  await git(
    root,
    "remote",
    "set-url",
    "origin",
    path.join(temp, "missing.git"),
  );
  assert.equal((await call("fetch")).status, 400);
  assert.equal((await call("snapshot")).data.base, "refs/remotes/origin/main");
});
test("local API rejects a missing token and an unrelated origin", async () => {
  for (const headers of [
    {},
    { "x-worktree-token": token, Origin: "https://example.org" },
  ]) {
    const res = await fetch(url + "/api", {
      method: "POST",
      headers,
      body: '{"action":"init"}',
    });
    assert.equal(res.status, 403);
  }
});
test("published comparison stays pinned if its tracking ref disappears", async () => {
  await git(root, "update-ref", "-d", "refs/remotes/origin/main");
  const { data } = await call("snapshot");
  assert.equal(data.base, "refs/remotes/origin/main");
  assert.ok(data.lanes.every((l) => l.comparison === null));
  assert.equal(
    (await call("base", { ref: "refs/heads/main" })).data.lanes[0].comparison
      .ahead,
    0,
  );
});
test("picker discovers named sibling repositories and groups linked worktrees", async () => {
  await writeFile(path.join(root, "package.json"), '{"name":"board-game"}');
  const clone = path.join(temp, "independent-clone");
  await git(temp, "clone", root, clone);
  await writeFile(path.join(clone, "package.json"), '{"name":"board-game"}');
  await git(
    root,
    "worktree",
    "add",
    "--detach",
    path.join(temp, "linked-board"),
    "HEAD",
  );
  const { data: list } = await call("discover");
  assert.deepEqual(
    list
      .filter((p) => p.name === "board-game")
      .map((p) => path.resolve(p.root))
      .sort(),
    [root, clone].sort(),
  );
});
