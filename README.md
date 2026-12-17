# opencode-pr-watch

An [OpenCode](https://opencode.ai) plugin that keeps a session attached to its GitHub pull request.

- **Auto-fix.** With auto-fix on, the session wakes up by itself when its PR gets a failing CI check, a new review thread or reply, a new comment or changes-requested review, or a merge conflict. The wake-up message lists what happened and asks the agent to fix it, push, and re-request review from the reviewers it answered.
- **PR status on session tabs.** Each watched session's title starts with its PR's status, so Desktop's tabs, the TUI's tabs and session lists all show it. See [Tab status](#tab-status).
- **PR status in OpenCode Desktop.** The pill above the composer shows the most urgent PR's status and remaining auto-fix wake-ups. Its menu shows review status, conflicts and up to three checks (failures first), plus a link to the full checks list. From there you can open the PR, toggle auto-fix and auto-archive, refresh, or dismiss a PR. Desktop also notifies you when a PR becomes ready, merges, closes, starts failing or conflicts, and shows auto-fix notices as toasts.

## Requirements

- OpenCode 2.6 or later and Git. The composer pill and notifications need OpenCode Desktop.
- The [GitHub CLI](https://cli.github.com), signed in (`gh auth status`).
- The first time Desktop loads the Psychoscript GUI, it asks you to enable the plugin and allow `server-write`, which its RPC calls to the server half use.

## Install

Install from GitHub and follow `master` for automatic updates:

```sh
opencode plugin add 'github:malachibazar/opencode-pr-watch#master'
```

This adds the plugin to your global `~/.config/opencode/opencode.json`. OpenCode installs the dependencies and loads the Psychoscript Desktop UI from `gui/plugin.toml`. For remote sessions, run the command on both the computer running Desktop and the server hosting the sessions.

### Switching from a local clone

In your global `opencode.json` or `opencode.jsonc`, **replace** `"./pr-watch"` (or the path to your clone) with `"github:malachibazar/opencode-pr-watch#master"`. Keep your other plugins. For example:

```jsonc
{
  "plugins": ["github:malachibazar/opencode-pr-watch#master"],
}
```

Save the file. OpenCode reloads the config automatically. You can keep the old clone on disk. Run `opencode plugin list` to verify that `pr-watch` shows the GitHub source instead of a local path.

### Updates

Keep `#master` in the source. [OpenCode checks the branch](https://opencode.ai/docs/plugins#manage) at startup and every 24 hours, then installs and reloads new commits. If an update fails to load, the previous version stays active. A local clone or a GitHub source without the branch won't update automatically.

To get the latest commit immediately:

```sh
opencode plugin update 'github:malachibazar/opencode-pr-watch#master'
```

## Use

| Command | Effect |
| --- | --- |
| `/autofix` | Toggle auto-fix for the session. |
| `/autofix on` / `/autofix off` | Turn auto-fix on or off. |
| `/autofix <PR URL or number>` | Watch that PR in this session and turn auto-fix on. |

The agent can turn auto-fix on itself with the `autofix` tool, passing a PR URL or number. Use it in sessions nobody types into, such as ones an automation starts: the agent opens its PR, calls `autofix`, and from then on the session wakes for that PR on its own.

When auto-fix turns on, the session gets everything still outstanding: failing checks, unresolved review threads and merge conflicts. After that, only new activity wakes it. Comments have no resolved state, so they count only when they are new.

`#12 · Review required · ⚡︎ 2/10 left` means PR #12 is waiting for review and has two automatic wake-ups left. The count turns orange at two and red at zero. `Auto-fix off` means auto-fix is disabled. On older servers that don't send a count, `Auto-fix on` means auto-fix is enabled. For multiple PRs, the pill shows the most urgent status and the lowest remaining count among open PRs. Open the pill for each PR's count and controls.

### Tab status

OpenCode Desktop has no plugin API for tab badges, but every tab shows its session's title. The plugin puts the most urgent PR's status in front of that title, so `🔴⚡ Fix login redirect` means the session's PR is failing and auto-fix is on.

| Mark | PR status |
| --- | --- |
| 🔴 | Failing checks |
| 🟠 | Merge conflict |
| 💬 | Changes requested |
| 🟡 | Checks running |
| 🔵 | Open, for example waiting for review |
| ⚪ | Draft |
| 🟢 | Ready to merge |
| 🟣 | Merged |
| ⚫ | Closed |
| ⚡ (after the status) | Auto-fix is on |

The mark follows the PR on every poll. If you rename the session, or OpenCode generates its title, the mark goes back in front of the new title. Dismissing the session's last PR removes it, and a fork drops the mark it copied from its parent.

The mark is part of the stored title, so it also appears in session search and on other clients. To turn tab status off, give the plugin the `tabTitles` option. The next poll removes existing marks:

```jsonc
{
  "plugins": [{ "package": "github:malachibazar/opencode-pr-watch#master", "options": { "tabTitles": false } }],
}
```

The session finds its PR in three ways:

- a PR the agent opens with `gh pr create` in that session;
- the PR for the branch checked out in the session's worktree (sessions in the main checkout skip this, since they share one branch);
- `/autofix <PR>`.

## How it works

- Each OpenCode location polls the PRs of its own sessions once a minute through `gh api graphql`.
- Wake-ups are queued user messages, so they never interrupt a turn in progress.
- Each PR gets 10 wake-ups. Reaching ready-to-merge resets its count. If a PR with zero left would wake the session again, auto-fix pauses for the session. Turn it back on to reset the count and pick up outstanding work.
- Confirmations appear as Desktop toasts, never as session messages, so they never become the agent's input.
- The Desktop UI is a Psychoscript plugin (`gui/plugin.toml` + `gui/init.js`). It has no build step: Desktop loads the CommonJS source directly and talks to the server half over the `pr-watch` RPC (`status`, `refresh`, `configure`, `dismiss`) and its events (`updated`, `notice`, `changed`).
- With auto-archive on, the session is archived once all its PRs are merged or closed.

## Limits

- Psychoscript GUI plugins cannot add badges to Desktop's native tab strip or inject CSS, so tab status is a title mark rather than a styled badge, and it shows no auto-fix count. The composer pill has the details.
- After the OpenCode service restarts, a session's PRs are polled again once its location loads, including when Desktop restores its tab.
- The GUI plugin API is experimental and may change between OpenCode releases.

## Develop

For local development, clone the repository and use Bun:

```sh
git clone https://github.com/malachibazar/opencode-pr-watch ~/.config/opencode/pr-watch
cd ~/.config/opencode/pr-watch
bun install
bun run typecheck
bun run typecheck:gui
bun test
```

Use `"./pr-watch"` in your global config **instead of** the GitHub entry while developing. OpenCode reloads the server part when `src/` changes, and Desktop reloads the Psychoscript GUI when files under `gui/` change. `gui/` must stay CommonJS (`require` / `module.exports`); `gui/tsconfig.json` checks it against `@opencode/plugin/gui-experimental` declarations.

## License

[MIT](LICENSE)
