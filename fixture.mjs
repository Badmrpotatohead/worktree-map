import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { git } from "./git.mjs";

export async function example() {
  const parent = await mkdtemp(path.join(tmpdir(), "worktree-map-example-"));
  const root = path.join(parent, "Exotherm");
  await mkdir(root);
  await git(root, "init", "-b", "main");
  await git(root, "config", "user.name", "Example Author");
  await git(root, "config", "user.email", "example@localhost");
  await git(root, "config", "commit.gpgSign", "false");
  await git(root, "config", "core.hooksPath", path.join(parent, "no-hooks"));
  async function commit(dir, file, content, message) {
    await writeFile(path.join(dir, file), content + "\n");
    await git(dir, "add", "--", file);
    await git(dir, "commit", "-qm", message);
  }
  await commit(root, "README.md", "# Exotherm", "Start project");
  const titles = {};
  async function branch(name, title) {
    const dir = path.join(parent, name.replaceAll("/", "-"));
    await git(root, "worktree", "add", "-qb", name, dir);
    titles["refs/heads/" + name] = title;
    return dir;
  }
  const board = await branch("board/health-guard", "Mechanical Health & Guard");
  for (let i = 1; i <= 9; i++)
    await commit(
      board,
      "board.txt",
      "Board revision " + i,
      "Refine mechanical counter " + i,
    );
  for (let i = 1; i <= 18; i++) {
    if (i === 12) {
      const fx = await branch("fx/five-wave", "Five-wave effects pass");
      await commit(fx, "effects.txt", "Five waves", "Add five-wave effects");
      await git(root, "merge", "--ff-only", "fx/five-wave");
    } else
      await commit(
        root,
        "engine.txt",
        "Engine revision " + i,
        "Update engine " + i,
      );
    if (i === 4) {
      const hud = await branch("ui/mobile-hud", "Mobile HUD layout");
      await commit(hud, "hud.txt", "Compact layout", "Adapt HUD for phones");
      await writeFile(
        path.join(hud, "layout.css"),
        ".hud { display: grid; }\n",
      );
    }
    if (i === 8) {
      const audio = await branch("audio/mix", "Ambient audio mix");
      await commit(audio, "mix.txt", "Ambient pass", "Balance ambient mix");
    }

    if (i === 15) await branch("docs/rulebook", "Rulebook updates");
  }
  const camera = await branch("camera/framing", "Camera framing");
  await writeFile(path.join(camera, "camera.json"), '{"zoom":2}\n');
  const remote = path.join(parent, "upstream.git");
  await git(root, "init", "--bare", "-b", "main", remote);
  await git(root, "remote", "add", "origin", remote);
  await git(root, "push", "-qu", "origin", "main");
  await git(root, "fetch", "origin");
  await writeFile(path.join(root, "landing.txt"), "Landing page draft\n");
  await git(root, "stash", "push", "-u", "-m", "Landing-page edits");
  return { root, titles, parent };
}
