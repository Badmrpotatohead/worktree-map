import { test, after, before } from "node:test";
import assert from "node:assert/strict";
import { writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { example } from "../fixture.mjs";
import {
  snapshot,
  detail,
  git,
  identify,
  recentCommits,
  commitPatch,
} from "../git.mjs";

let f, s, board;
before(async () => {
  f = await example();
  s = await snapshot(await identify(f.root));
  board = s.lanes.find((l) => l.name === "board/health-guard");
});
after(async () => {
  if (f) await rm(f.parent, { recursive: true, force: true, maxRetries: 3 });
});
test("separate branch reachability, remote tracking, worktree and stash state", async () => {
  assert.equal(s.lanes.length, 7);
  assert.equal(s.base, "refs/remotes/origin/main");
  assert.deepEqual([board.comparison.ahead, board.comparison.behind], [9, 18]);
  for (const oid of [s.baseOid, board.oid, board.comparison.fork]) {
    assert.equal(
      s.commitTimes[oid],
      Number(await git(f.root, "show", "-s", "--format=%ct", oid)),
    );
  }
  assert.ok(board.work.path);
  assert.equal(board.upstream, "");
  assert.equal(
    s.lanes.find((l) => l.name === "fx/five-wave").comparison.ahead,
    0,
  );
  assert.equal(
    s.lanes.find((l) => l.name === "camera/framing").work.files.length,
    1,
  );
  assert.match(
    await detail(f.root, s, s.stashes[0].oid, "stash"),
    /landing.txt/,
  );
  assert.match(await detail(f.root, s, board.id, "branch"), /board.txt/);
});
test("history includes divergent branches, filters by ref, and opens the selected commit", async () => {
  const all = await recentCommits(f.root, s);
  const tree = (await git(f.root, "rev-parse", "HEAD^{tree}")).trim();
  const later = (
    await git(f.root, "commit-tree", tree, "-p", "HEAD", "-m", "Later commit")
  ).trim();
  await git(f.root, "update-ref", "refs/heads/history-probe", later);
  assert.ok(!(await recentCommits(f.root, s)).some((c) => c.oid === later));
  await git(f.root, "update-ref", "-d", "refs/heads/history-probe");
  const published = await recentCommits(f.root, s, s.base);
  const boardOnly = await recentCommits(f.root, s, board.ref);
  assert.ok(all.some((c) => c.oid === board.oid));
  assert.equal(boardOnly[0].oid, board.oid);
  assert.ok(boardOnly[0].refs.includes(board.name));
  assert.equal(published[0].oid, s.baseOid);
  assert.ok(!published.some((c) => c.oid === board.oid));
  assert.equal(new Set(all.map((c) => c.oid)).size, all.length);
  assert.match(await commitPatch(f.root, board.oid), /board.txt/);
  assert.match(await commitPatch(f.root, boardOnly.at(-1).oid), /README.md/);
  await assert.rejects(commitPatch(f.root, "HEAD"), /Invalid commit/);
});
test("staging and undoing the working copy still produces two independent diffs", async () => {
  await writeFile(path.join(board.work.path, "board.txt"), "staged edit\n");
  await git(board.work.path, "add", "board.txt");
  await writeFile(
    path.join(board.work.path, "board.txt"),
    "Board revision 9\n",
  );
  const snap = await snapshot(f.root);
  const b = snap.lanes.find((l) => l.id === board.id);
  assert.deepEqual(b.work.files, [{ xy: "MM", path: "board.txt" }]);
  assert.ok(b.work.editedAt > 0);
  assert.equal(b.work.editAgeUnknown, true);
  for (const type of ["staged", "unstaged"])
    assert.match(await detail(f.root, snap, b.id, type), /staged edit/);
});
test("same stash object remains inspectable after indices shift", async () => {
  await writeFile(path.join(f.root, "new.txt"), "next stash");
  await git(f.root, "stash", "push", "-u", "-m", "New");
  assert.match(
    await detail(f.root, s, s.stashes[0].oid, "stash"),
    /landing.txt/,
  );
});
test("local merge only reaches the published integration ref after push", async () => {
  await git(f.root, "merge", "--no-edit", "board/health-guard");
  let snap = await snapshot(f.root);
  assert.equal(snap.lanes.find((l) => l.id === board.id).comparison.ahead, 9);
  await git(f.root, "push", "origin", "main");
  await git(f.root, "fetch", "origin");
  snap = await snapshot(f.root);
  assert.equal(snap.lanes.find((l) => l.id === board.id).comparison.ahead, 0);
  assert.equal(snap.lanes.find((l) => l.id === board.id).work.files.length, 1);
});
test("detached, missing folders, and absent comparison refs stay identifiable", async () => {
  const dir = path.join(f.parent, "detached");
  await git(f.root, "worktree", "add", "--detach", dir, "main");
  await git(f.root, "branch", "unopened");
  let snap = await snapshot(f.root, "refs/heads/removed");
  assert.equal(snap.baseOid, undefined);
  assert.ok(snap.lanes.every((l) => l.comparison === null));
  assert.ok(snap.lanes.some((l) => !l.ref && l.work));
  assert.equal(snap.lanes.find((l) => l.name === "unopened").work, null);
  await rm(dir, { recursive: true, force: true });
  snap = await snapshot(f.root);
  assert.ok(snap.lanes.some((l) => !l.ref && l.work?.error));
});
