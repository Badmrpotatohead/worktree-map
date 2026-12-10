# Worktree Map

A local browser tool for seeing which Git work has reached your integration branch. Open a repository and follow its branch lanes to their task titles, worktree folders, outstanding commits, and local edits.

![Exotherm branch map showing three branches outside origin/main](docs/branch-map.png)

## Run it

Install Node.js 22 or newer and Git with `git worktree list --porcelain -z` support. No npm packages or build step are required.

```sh
node server.mjs --open
```

Launch from your project to open its Git checkout, or from the app folder to resume your last real repository. Use the project switcher to search local repositories by package name or folder. The switcher checks common development folders, siblings of known projects, and Git’s global maintenance registry. Linked worktrees share a project entry. Independent clones retain their paths.

Use `--workspace DIRECTORY` to discover repositories under another workspace, `--repo PATH` to open a particular checkout, and `--port 4100` for a bookmarkable address. The optional `--demo` flag creates a temporary example and preserves your saved real project. Stop the server with Ctrl+C.

## Read the map

- The **Comparing with** control shows the integration ref and lets you change it. The default prefers the default branch of origin, then familiar main or master refs. If there is no recognized default, select one in Project settings.
- Read the map from older activity on the left to today on the right. Curves connect a branch tip to its merge base on a segmented time axis. Each station represents one tip. Amber numbers count unmerged commits and purple numbers count tracked edits. Select a station for files, commits, and diffs.
- Needs attention opens on named branches with unmerged commits or tracked edits from today or yesterday. Change Activity, Type, and Status to widen the map. File modification times estimate edit recency. Staged or missing paths with uncertain edit times stay eligible. Active operations and worktree errors also qualify. The comparison marker stays in view.
- Mute a tip from its inspector and restore it from **Muted**. Preferences are saved per local repository. Search includes muted and archived work.
- Archive groups filtered-out clean integrated tips, backup and preserve branches, and tips whose last commit is at least seven days old. Tracked edits, ongoing operations, and unavailable worktrees stay visible. Search includes archived tips.
- The amber label counts branch-only commits. Select the lane to see the count on the other side. In the example, Mechanical Health & Guard has **9 commits outside origin/main**, while origin/main has **18 commits outside the board branch**.
- “Merged” means the comparison tip can reach the branch tip in Git history. A squash or cherry-pick can carry the same changes under different IDs. A revert can remove a feature after integration. Use the diff and history when investigating those cases.
- The inspector identifies the checked-out worktree folder. Dirty files, conflicts, and operations have separate labels. The inspector shows staged and unstaged patches separately and lists untracked paths. Branches without a folder and detached worktrees remain visible.
- Stashes are shared across the repository. Select one to see the changed paths in its saved snapshot.
- Type **/** to search by title, ref, or folder. Use Tab and Enter to inspect a lane and Escape to return. If a selected branch changes while you inspect it, choose **Reload details** when ready.
- Filesystem notifications and periodic reconciliation update the local map. **Fetch** explicitly updates the selected remote’s tracking refs. The footer shows repository-wide fetch freshness. Remote authentication uses the local Git configuration.

## History

Open **History** for up to 100 recent commits reachable from local branches, fetched remote-tracking branches, and detached worktrees. Choose a branch to follow its history alone. Each entry shows its subject, short ID, author, age, and any branch tips pointing to it. Select an entry to see the patch. Merge patches are relative to the first parent.

## Task titles and launchers

A launcher such as Orbit can start the same executable with `--repo` and optionally `--titles`. This version includes the launcher interface. Installing it in Orbit’s own UI is a separate integration.

```sh
node server.mjs --repo "/projects/Exotherm" --titles "/projects/task-titles.json" --open
```

You can also import this JSON under **Project settings → Agent task titles**. Supply the absolute path of the repository or one of its linked worktrees. Titles apply only to this repository. A separate clone with the same branch names has independent metadata.

```json
{
  "repository": "/projects/Exotherm",
  "titles": {
    "refs/heads/board/health-guard": "Mechanical Health & Guard"
  },
  "worktrees": {
    "/projects/Exotherm-camera": "Camera framing"
  }
}
```

A manual display title takes priority. When imported branch and folder titles disagree, the lane falls back to the Git name. Clear a manual title to restore the automatic label. The repo chooser, comparison ref and imported/manual labels are stored on this machine under `~/.worktree-map`. Set `WORKTREE_MAP_HOME` to use a different settings folder.

## Development

```sh
npm test
npm run demo
```

The tests generate isolated real repositories and exercise divergent histories, working-copy states, stashes and integration. The UI uses native browser controls and an SVG branch diagram. The server binds to IPv4 loopback, validates the request host and authorizes API requests with a per-process token. Use it with local repositories you trust. Git reads local configuration, and fetching uses your configured remote transport.

The app does not merge, push, prune worktrees, or start agents.
## Prepare a review

Choose **Prepare review**, select the version both reviewers should use, and add expected changes by task, commit subject, or full commit ID. The check freezes the commit IDs in that dialog. **Included** means the selected changes' affected files match the target revision. **Missing** means those files match their pre-change versions. Other file differences and ambiguous merges need verification. Uncommitted edits are outside a commit-based review.

Copy the instructions to give both agents the same repository, full commit ID, and expected changes. Enter the full commit ID reported by a running build to compare it with the target. A matching identifier records what that build reports. Mark a completed review to save a project baseline. The next review lists subsequent commits with inspectable patches and flags diverging history.

Use **Watch this work** in a branch inspector to keep outstanding work visible across map filters. It falls out of the watch override once integrated and clean.
