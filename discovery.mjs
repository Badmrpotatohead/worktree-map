import path from "node:path";
import { readdir, readFile, realpath, stat } from "node:fs/promises";

export async function projectName(root) {
  try {
    const name = JSON.parse(
      await readFile(path.join(root, "package.json"), "utf8"),
    ).name;
    if (typeof name === "string" && name.length && name.length <= 120)
      return name;
  } catch {
    /* Many Git projects have no package manifest. */
  }
  return path.basename(root);
}

// Scan each workspace one level deep. Resolve linked checkouts to the main
// checkout, but retain separate entries for independent clones.
export async function discover(roots, known = []) {
  const candidates = new Set(known.filter(Boolean));
  for (const root of new Set(roots.filter(Boolean))) {
    candidates.add(root);
    const children = await readdir(root, { withFileTypes: true }).catch(
      () => [],
    );
    for (const child of children) {
      if (
        child.isDirectory() &&
        !child.name.startsWith(".") &&
        child.name !== "node_modules"
      )
        candidates.add(path.join(root, child.name));
    }
  }
  const found = new Map(),
    pending = [...candidates];
  async function inspect() {
    for (let candidate = pending.pop(); candidate; candidate = pending.pop()) {
      try {
        let root = await realpath(candidate);
        let marker = path.join(root, ".git");
        if ((await stat(marker)).isFile()) {
          const pointer = (await readFile(marker, "utf8")).trim();
          if (!pointer.startsWith("gitdir: ")) continue;
          marker = await realpath(path.resolve(root, pointer.slice(8)));
          const relative = await readFile(
            path.join(marker, "commondir"),
            "utf8",
          ).catch(() => "");
          if (relative) {
            marker = await realpath(path.resolve(marker, relative.trim()));
            if (path.basename(marker) === ".git") root = path.dirname(marker);
          }
        }
        const common = await realpath(marker);
        if (!(await stat(path.join(common, "HEAD"))).isFile()) continue;
        const key =
          process.platform === "win32" ? common.toLowerCase() : common;
        if (!found.has(key))
          found.set(key, { root, name: await projectName(root) });
      } catch {
        /* Inaccessible and removed checkouts can be skipped independently. */
      }
    }
  }
  await Promise.all(Array.from({ length: 8 }, inspect));
  return [...found.values()].sort(
    (a, b) => a.name.localeCompare(b.name) || a.root.localeCompare(b.root),
  );
}
