# opencode-pr-watch

An [OpenCode](https://opencode.ai) plugin that keeps a session attached to its GitHub pull request.

- **Auto-fix.** With auto-fix on, the session wakes up by itself when its PR gets a failing CI check, a new review thread or reply, a new comment or changes-requested review, or a merge conflict. The wake-up message lists what happened and asks the agent to fix it, push, and re-request review from the reviewers it answered.
- **PR status in OpenCode Desktop.** Open chat tabs show PR status and remaining auto-fix wake-ups, even in the background. The pill above the composer opens a menu with review status, conflicts and up to three checks (failures first), plus a link to the full checks list. From there you can open the PR, toggle auto-fix and auto-archive, refresh, or dismiss a PR. Desktop also notifies you when a PR becomes ready, merges, closes, starts failing or conflicts.

## Requirements

- OpenCode 2.4 or later and Git. Tab badges and the status pill need OpenCode Desktop.
- The [GitHub CLI](https://cli.github.com), signed in (`gh auth status`).

## Install

Install from GitHub and follow `master` for automatic updates:

```sh
opencode plugin add 'github:malachibazar/opencode-pr-watch#master'
```

This adds the plugin to your global `~/.config/opencode/opencode.json`. OpenCode installs the dependencies and loads the prebuilt Desktop UI. For remote sessions, run the command on both the computer running Desktop and the server hosting the sessions.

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

`Review ⚡ 2/10` means the PR is waiting for review and has two automatic wake-ups left. The count turns orange at two and red at zero. `Off` means auto-fix is disabled. On older servers that don't send a count, `On` means auto-fix is enabled. For multiple PRs, the tab shows the most urgent status and the lowest remaining count among open PRs. Open the pill for each PR's count.

The session finds its PR in three ways:

- a PR the agent opens with `gh pr create` in that session;
- the PR for the branch checked out in the session's worktree (sessions in the main checkout skip this, since they share one branch);
- `/autofix <PR>`.

## How it works

- Each OpenCode location polls the PRs of its own sessions once a minute through `gh api graphql`.
- Wake-ups are queued user messages, so they never interrupt a turn in progress.
- Each PR gets 10 wake-ups. Reaching ready-to-merge resets its count. If a PR with zero left would wake the session again, auto-fix pauses for the session. Turn it back on to reset the count and pick up outstanding work.
- Confirmations appear as Desktop toasts, never as session messages, so they never become the agent's input.
- With auto-archive on, the session is archived once all its PRs are merged or closed.

## Limits

- Desktop has no dedicated tab badge slot. The plugin styles horizontal and vertical chat tabs using Desktop's tab markup. Narrow tabs use icons or a color marker and a shorter count. Very small tabs hide badges. The composer pill works independently of that markup.
- After the OpenCode service restarts, a session's PRs are polled again once its location loads, including when Desktop restores its tab.
- The GUI plugin API is experimental and may change between OpenCode releases.

## Develop

For local development, clone the repository and use Bun:

```sh
git clone https://github.com/malachibazar/opencode-pr-watch ~/.config/opencode/pr-watch
cd ~/.config/opencode/pr-watch
bun install
bun run typecheck
bun --conditions=browser test   # exercises the Desktop GUI with Solid's browser runtime
bun run build:gui
```

Use `"./pr-watch"` in your global config **instead of** the GitHub entry while developing. OpenCode reloads the server part when `src/` changes and the Desktop UI when `dist/` changes.

Commit `dist/gui-experimental.cjs` with GUI changes. GitHub installs use that bundle directly. Keep the script named `build:gui`: a script named `build` triggers npm's Git dependency preparation during installation.

## License

[MIT](LICENSE)
