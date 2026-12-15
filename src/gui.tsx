import { createComputed, mapArray, onCleanup } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import {
  ComposerPill,
  createKeyed,
  Plugin,
  Style,
  type ComposerPillRow,
  type ComposerPillTone,
  type IconName,
} from "@opencode/plugin/gui"
import { PrWatch, type Pull, type PullStatus, type Watch } from "./rpc.ts"
import { active, remaining, tabRule, tabStyles, usage } from "./tabs.ts"

// Most urgent first: the pill shows the most urgent open PR.
const ORDER: readonly PullStatus[] = ["failing", "conflict", "changes", "pending", "open", "draft", "ready", "merged", "closed"]
const byUrgency = (a: Pull, b: Pull) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status)

const TONE: Record<PullStatus, ComposerPillTone | undefined> = {
  failing: "danger",
  conflict: "danger",
  changes: "warning",
  pending: "warning",
  open: undefined,
  draft: undefined,
  ready: "success",
  merged: "success",
  closed: undefined,
}

const ICON: Record<PullStatus, IconName> = {
  failing: "circle-x",
  conflict: "warning",
  changes: "comment",
  pending: "status-active",
  open: "branch",
  draft: "edit",
  ready: "circle-check",
  merged: "check",
  closed: "circle-ban-sign",
}

// The host sizes the pill's menu to its widest row, so long PR titles would stretch it across the window.
const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text)

const checkState = (result: string) => {
  if (result === "Failed") return "failing"
  if (result === "Running") return "pending"
  if (result === "Passed") return "ready"
  return "closed"
}

function checkRows(pull: Pull, open: () => void): ComposerPillRow[] {
  if (!pull.checks?.length) return []
  const rank = (result: string) => ORDER.indexOf(checkState(result))
  const checks = [...pull.checks].sort((a, b) => rank(a.result) - rank(b.result))
  const rows: ComposerPillRow[] = checks.slice(0, 3).map(({ name, result }, i) => ({
    id: `${pull.url}:check:${i}`,
    label: clip(name, 42),
    detail: result,
    icon: ICON[checkState(result)],
    tone: TONE[checkState(result)],
    run: open,
  }))
  if (checks.length > rows.length) rows.push({ id: `${pull.url}:checks`, label: "View all checks", run: open })
  return rows
}

const NOTIFY: Partial<Record<PullStatus, (pull: Pull) => { title: string; variant?: "error" }>> = {
  ready: (pull) => ({ title: `PR #${pull.number} is ready to merge` }),
  merged: (pull) => ({ title: `PR #${pull.number} merged` }),
  closed: (pull) => ({ title: `PR #${pull.number} closed` }),
  failing: (pull) => ({ title: `PR #${pull.number}: ${pull.detail}`, variant: "error" }),
  conflict: (pull) => ({ title: `PR #${pull.number} has merge conflicts`, variant: "error" }),
}

export default Plugin.define({
  setup(ctx) {
    const [watches, setWatches] = createStore<Record<string, Watch>>({})
    const save = (serverID: string, watch: Watch) => setWatches(`${serverID}\n${watch.sessionID}`, reconcile(watch))

    // Keep background notifications alive when the user switches servers or sessions.
    createComputed(mapArray(() => ctx.servers.list(), (serverID) => {
      createKeyed(
        () => {
          const server = ctx.servers.get(serverID)
          return server?.connected ? server.client : undefined
        },
        (client) => {
          const api = client.rpc(PrWatch)
          onCleanup(api.events.on("updated", (event) => save(serverID, event.data)))
          onCleanup(api.events.on("notice", (event) => void ctx.toast.show({ title: "Auto-fix", description: event.data.text })))
          onCleanup(
            api.events.on("changed", (event) => {
              const message = NOTIFY[event.data.pull.status]?.(event.data.pull)
              if (!message) return
              void ctx.attention.notify({
                ...message,
                message: event.data.pull.title,
                session: { server: serverID, id: event.data.sessionID },
                id: event.data.id,
              })
            }),
          )
        },
      )
    }))

    // Seed each tab once, including restored background tabs. Subsequent polls arrive through "updated".
    const sessions = () => ctx.tabs.list().flatMap((tab) => tab.session ?? [])
    createComputed(mapArray(sessions, (session) => {
      createKeyed(
        () => {
          const directory = session.location?.directory
          return !session.pending && session.server.connected && directory ? { client: session.server.client, directory } : undefined
        },
        ({ client, directory }) => {
          let cancelled = false
          onCleanup(() => (cancelled = true))
          const attempt = (left: number): void => {
            client.rpc(PrWatch)
              .status({ sessionID: session.id }, { location: { directory } })
              .then((watch) => {
                if (!cancelled) save(session.server.id, watch)
              })
              .catch((error: unknown) => {
                if (cancelled) return
                // A location can answer rpc.unavailable while its plugins are loading.
                if (left > 0) setTimeout(() => !cancelled && attempt(left - 1), 2_000)
                else console.error("[pr-watch] status failed", error)
              })
          }
          attempt(3)
        },
        { equals: (a, b) => a.directory === b.directory && a.client === b.client },
      )
    }))

    ctx.add(Style, () => {
      const rules = sessions().flatMap((session) => {
        const watch = watches[session.key]
        if (!session.server.connected || !watch?.pulls.length) return []
        return tabRule(session.tab, watch, [...watch.pulls].sort(byUrgency)[0]!)
      })
      return rules.length ? [tabStyles, ...rules].join("\n") : undefined
    })

    ctx.add(ComposerPill, {
      id: "pulls",
      show: (input) => {
        const { server, id: sessionID, key, directory } = input.session
        const watch = watches[key]
        if (!watch || watch.pulls.length === 0) return undefined
        const location = { location: { directory } }
        const pulls = [...watch.pulls].sort(byUrgency)
        const lead = pulls[0]!
        const budget = remaining(pulls)
        const api = () => server.client.rpc(PrWatch)
        const run = (fn: () => Promise<Watch>) => () =>
          void fn().then((watch) => save(server.id, watch)).catch((error: unknown) =>
            ctx.toast.show({ variant: "error", title: "PR watch failed", description: String(error) }),
          )

        const rows: ComposerPillRow[] = [
          ...pulls.flatMap((pull): ComposerPillRow[] => {
            const open = () => ctx.system.openExternal(pull.url)
            const details: ComposerPillRow[] = [{
              id: pull.url,
              label: `#${pull.number} ${clip(pull.title, 40)}`,
              icon: ICON[pull.status],
              tone: TONE[pull.status],
              detail: pull.detail,
              run: open,
            }]
            if (!active(pull)) return details
            if (pull.review && pull.review !== pull.detail)
              details.push({ id: `${pull.url}:review`, label: "Reviews", detail: pull.review, icon: "comment", run: open })
            if (pull.conflict && pull.status !== "conflict")
              details.push({ id: `${pull.url}:conflict`, label: "Merge conflict", icon: "warning", tone: "danger", run: open })
            if (pulls.length > 1 && watch.autofix && pull.budget)
              details.push({ id: `${pull.url}:budget`, label: `#${pull.number} wake-ups left`, detail: usage(pull.budget) })
            return [...details, ...checkRows(pull, () => ctx.system.openExternal(`${pull.url}/checks`))]
          }),
          {
            id: "autofix",
            label: watch.autofix ? "Auto-fix is on" : "Turn on auto-fix",
            detail: budget?.left === 0 ? "Limit reached" : watch.autofix && budget ? `${usage(budget)} wake-ups left` : undefined,
            icon: watch.autofix ? "check" : "refresh",
            tone: !watch.autofix ? undefined : budget?.left === 0 ? "danger" : budget && budget.left <= 2 ? "warning" : "success",
            run: run(() => api().configure({ sessionID, autofix: !watch.autofix }, location)),
          },
          {
            id: "archive",
            label: "Auto-archive on merge or close",
            icon: watch.archiveOnMerge ? "check" : "archive",
            run: run(() => api().configure({ sessionID, archiveOnMerge: !watch.archiveOnMerge }, location)),
          },
          { id: "refresh", label: "Refresh now", icon: "refresh", run: run(() => api().refresh({ sessionID }, location)) },
          ...pulls.map((pull) => ({
            id: `dismiss:${pull.url}`,
            label: `Dismiss #${pull.number}`,
            icon: "close-small" as const,
            run: run(() => api().dismiss({ sessionID, url: pull.url }, location)),
          })),
        ]

        const label = `${pulls.length === 1 ? `#${lead.number}` : `${pulls.length} PRs`} · ${lead.detail}`
        const suffix = !watch.autofix ? "Auto-fix off" : budget ? `⚡︎ ${usage(budget)} left` : "Auto-fix on"
        return {
          icon: ICON[lead.status],
          tone: TONE[lead.status],
          label: active(lead) ? `${label} · ${suffix}` : label,
          title: pulls.length === 1 ? lead.title : "Pull requests",
          rows,
        }
      },
    })
  },
})
