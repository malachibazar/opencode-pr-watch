import { expect, test } from "bun:test"
import plugin from "../src/index.ts"
import { markOf, retitle, unmark } from "../src/marks.ts"
import type { Pull, PullStatus } from "../src/rpc.ts"

const pull = (status: PullStatus, number = 1): Pull => ({
  url: `https://github.com/acme/app/pull/${number}`,
  repo: "acme/app",
  number,
  title: "Fix login",
  branch: "fix-login",
  status,
  detail: status,
})

const entry = (pulls: Pull[], extra: Record<string, unknown> = {}) => ({
  directory: "/repo",
  autofix: false,
  archiveOnMerge: false,
  pulls: Object.fromEntries(pulls.map((p) => [p.url, { pull: p, seen: [], wakes: 0 }])),
  dismissed: [],
  branchChecked: 0,
  ...extra,
})

test("marks a session with its most urgent PR", () => {
  expect(markOf([], false)).toBeUndefined()
  expect(markOf([pull("ready", 1), pull("failing", 2), pull("merged", 3)], false)).toBe("🔴")
  expect(markOf([pull("pending")], true)).toBe("🟡⚡")
  // Auto-fix has nothing left to do once the PR is merged or closed.
  expect(markOf([pull("merged")], true)).toBe("🟣")
})

test("swaps marks without touching the rest of the title", () => {
  expect(unmark("🔴⚡ Fix login")).toBe("Fix login")
  expect(unmark("Fix 🔴 login")).toBe("Fix 🔴 login")
  expect(retitle("🟡 Fix login", "🟡", "🟢")).toBe("🟢 Fix login")
  expect(retitle("🟢 Fix login", "🟢", undefined)).toBe("Fix login")
  // Before the plugin has marked a title, a leading emoji is the person's own.
  expect(retitle("🟢 Garden", undefined, "🔴")).toBe("🔴 🟢 Garden")
})

type Event = { type: string; data: Record<string, string> }

function events() {
  const pending: Event[] = []
  let wake: (() => void) | undefined
  return {
    push(event: Event) {
      pending.push(event)
      wake?.()
    },
    async *iterate(signal?: AbortSignal) {
      while (!signal?.aborted) {
        const next = pending.shift()
        if (next) {
          yield next
          continue
        }
        await new Promise<void>((resolve) => {
          wake = resolve
          signal?.addEventListener("abort", () => resolve(), { once: true })
        })
        wake = undefined
      }
    },
  }
}

/** Runs the server part against in-memory storage and sessions. */
async function start(options: {
  entries?: Record<string, ReturnType<typeof entry>>
  titles?: Record<string, string | undefined>
  tabTitles?: boolean
}) {
  const storage = new Map<string, unknown>(Object.entries(options.entries ?? {}).map(([id, value]) => [`watch/${id}`, value]))
  const titles = new Map(Object.entries(options.titles ?? {}))
  const bus = events()
  let handlers: any
  const ctx = {
    location: { directory: "/repo", project: { canonical: "/repo" } },
    options: options.tabTitles === undefined ? {} : { tabTitles: options.tabTitles },
    storage: {
      get: async (key: string) => storage.get(key),
      set: async (key: string, value: unknown) => void storage.set(key, value),
      remove: async (key: string) => void storage.delete(key),
      scan: async ({ prefix }: { prefix: string }) => ({
        entries: [...storage].filter(([key]) => key.startsWith(prefix)).map(([key, value]) => ({ key, value })),
      }),
    },
    session: {
      get: async ({ sessionID }: { sessionID: string }) => {
        if (!titles.has(sessionID)) throw { _tag: "Session.NotFoundError" }
        return { id: sessionID, title: titles.get(sessionID), location: { directory: "/repo" } }
      },
      update: async ({ sessionID, title }: { sessionID: string; title?: string }) => {
        if (title === undefined) return
        titles.set(sessionID, title)
        bus.push({ type: "session.renamed", data: { sessionID, title } })
      },
      prompt: async () => {},
    },
    rpc: {
      register: async (_definition: unknown, implementation: unknown) => {
        handlers = implementation
        return { events: { emit: async () => {} } }
      },
    },
    tool: { hook: async () => {}, transform: async () => {} },
    command: { transform: async () => {} },
    event: { subscribe: ({ signal }: { signal?: AbortSignal }) => bus.iterate(signal) },
  }
  const stop = (await plugin.setup(ctx as any)) as () => void
  return {
    titles,
    bus,
    stop,
    rpc: () => handlers,
    mark: (sessionID: string) => (storage.get(`watch/${sessionID}`) as { mark?: string } | undefined)?.mark,
  }
}

async function until(check: () => boolean) {
  for (let i = 0; i < 100 && !check(); i++) await new Promise((resolve) => setTimeout(resolve, 10))
  expect(check()).toBe(true)
}

test("marks saved sessions on start and keeps the mark through renames", async () => {
  const server = await start({ entries: { ses_a: entry([pull("merged")]) }, titles: { ses_a: "Fix login" } })
  try {
    await until(() => server.titles.get("ses_a") === "🟣 Fix login")
    expect(server.mark("ses_a")).toBe("🟣")

    // Someone renames the session: the mark goes back in front of the new title.
    server.titles.set("ses_a", "Login redirect")
    server.bus.push({ type: "session.renamed", data: { sessionID: "ses_a", title: "Login redirect" } })
    await until(() => server.titles.get("ses_a") === "🟣 Login redirect")

    await server.rpc().dismiss({ sessionID: "ses_a", url: pull("merged").url })
    expect(server.titles.get("ses_a")).toBe("Login redirect")
    expect(server.mark("ses_a")).toBeUndefined()
  } finally {
    server.stop()
  }
})

test("waits for title generation before marking an untitled session", async () => {
  const server = await start({ entries: { ses_a: entry([pull("closed")]) }, titles: { ses_a: undefined } })
  try {
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(server.titles.get("ses_a")).toBeUndefined()

    server.titles.set("ses_a", "Fix login")
    server.bus.push({ type: "session.renamed", data: { sessionID: "ses_a", title: "Fix login" } })
    await until(() => server.titles.get("ses_a") === "⚫ Fix login")
  } finally {
    server.stop()
  }
})

test("drops the mark a fork copied from its parent", async () => {
  const server = await start({
    entries: { ses_a: entry([pull("merged")], { mark: "🟣" }) },
    titles: { ses_a: "🟣 Fix login", ses_b: "🟣 Fix login" },
  })
  try {
    server.bus.push({ type: "session.forked", data: { sessionID: "ses_b", parentID: "ses_a" } })
    await until(() => server.titles.get("ses_b") === "Fix login")
    expect(server.titles.get("ses_a")).toBe("🟣 Fix login")
  } finally {
    server.stop()
  }
})

test("removes marks when tab titles are turned off", async () => {
  const server = await start({
    entries: { ses_a: entry([pull("merged")], { mark: "🟣" }) },
    titles: { ses_a: "🟣 Fix login" },
    tabTitles: false,
  })
  try {
    await until(() => server.titles.get("ses_a") === "Fix login")
    expect(server.mark("ses_a")).toBeUndefined()
  } finally {
    server.stop()
  }
})
