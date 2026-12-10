import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "../git.mjs";
import { prepareReview } from "../review.mjs";

test("review evidence distinguishes missing, integrated, rewritten, later-edited and reverted changes", async () => {
  const cwd = await mkdtemp(path.join(tmpdir(), "review-target-"));
  try {
    await git(cwd, "init", "-b", "main");
    for (const [key, value] of [
      ["user.name", "Test"],
      ["user.email", "test@localhost"],
      ["commit.gpgSign", "false"],
      ["core.hooksPath", path.join(cwd, "no-hooks")],
    ])
      await git(cwd, "config", key, value);
    async function commit(value, title) {
      await writeFile(path.join(cwd, "board.txt"), value);
      await git(cwd, "add", "board.txt");
      await git(cwd, "commit", "-qm", title);
      return (await git(cwd, "rev-parse", "HEAD")).trim();
    }
    const base = await commit("old", "Initial board"),
      board = await commit("new", "Board counters"),
      later = await commit("newer", "Adjust counters");
    const check = async (target) =>
      (await prepareReview(cwd, target, [board], base)).checks[0];
    assert.equal((await check(base)).status, "Missing");
    assert.equal((await check(board)).status, "Included");
    assert.equal((await check(later)).status, "Needs verification");
    const revert = await commit("old", "Restore original board");
    assert.deepEqual(
      [(await check(revert)).status, (await check(revert)).reachable],
      ["Missing", true],
    );
    await git(cwd, "switch", "-c", "rewrite", base);
    const rewritten = await commit("new", "Equivalent implementation");
    assert.deepEqual(
      [(await check(rewritten)).status, (await check(rewritten)).reachable],
      ["Included", false],
    );
    const { since } = await prepareReview(cwd, later, [], base);
    assert.equal(since.added, 2);
    assert.equal(since.commits[0].oid, later);
    await assert.rejects(prepareReview(cwd, "HEAD", [], base));
  } finally {
    await rm(cwd, { recursive: true, force: true, maxRetries: 3 });
  }
});
