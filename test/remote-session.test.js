import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

const root = join(import.meta.dir, "..")

function signal() {
  const listeners = new Set()
  return {
    Connect(callback) {
      listeners.add(callback)
      return {
        Disconnect() {
          listeners.delete(callback)
        },
        get Connected() {
          return listeners.has(callback)
        },
      }
    },
    Once(callback) {
      const connection = this.Connect((...args) => {
        connection.Disconnect()
        callback(...args)
      })
      return connection
    },
    Wait() {
      return new Promise((resolve) => {
        this.Once((...args) => resolve(args.length > 1 ? args : args[0]))
      })
    },
    Fire(...args) {
      for (const callback of [...listeners]) callback(...args)
    },
    get size() {
      return listeners.size
    },
  }
}

function fakeTask() {
  const delays = []
  return {
    spawn(callback, ...args) {
      Promise.resolve().then(() => callback(...args)).catch(() => {})
      return { cancel() {} }
    },
    defer(callback, ...args) {
      return this.spawn(callback, ...args)
    },
    delay(seconds, callback, ...args) {
      const handle = {
        cancelled: false,
        seconds,
        run() {
          if (!this.cancelled) callback(...args)
        },
      }
      delays.push(handle)
      return handle
    },
    cancel(handle) {
      handle.cancelled = true
    },
    async wait() {
      return 0
    },
    flush() {
      for (const handle of delays.splice(0)) handle.run()
    },
  }
}

function loadCommonJs(file, requireFn, task) {
  const module = { exports: {} }
  const fn = new Function("require", "module", "exports", "task", readFileSync(file, "utf8"))
  fn(requireFn, module, module.exports, task)
  return module.exports
}

async function settle() {
  for (let i = 0; i < 12; i++) await Promise.resolve()
  await new Promise((resolve) => setTimeout(resolve, 0))
}

test("Psychoscript composer pill tracks local and remote sessions and their actions", async () => {
  const task = fakeTask()
  const format = loadCommonJs(join(root, "gui/format.js"), () => undefined, task)
  const definition = loadCommonJs(
    join(root, "gui/init.js"),
    (name) => {
      if (name === "@opencode/plugin") return { defineWindow: (setup) => ({ setup }) }
      if (name === "@opencode/ui") return {}
      if (name === "./format") return format
      throw new Error(`unexpected require: ${name}`)
    },
    task,
  )

  let current = "sidecar"
  const tabsChanged = signal()
  const serversChanged = signal()
  const connected = signal()
  const rpcEvents = signal()
  const disposing = signal()
  const calls = []
  const toasts = []
  const notifications = []
  const opened = []
  const errors = []
  let onEventPrefix
  let onEventOptions
  let pill
  let watchVersion = 0

  const localWatch = {
    sessionID: "shared",
    autofix: false,
    archiveOnMerge: false,
    pulls: [
      {
        url: "https://github.com/acme/repo/pull/11",
        repo: "acme/repo",
        number: 11,
        title: "local title",
        branch: "feat/local",
        status: "open",
        detail: "Review required",
        budget: { left: 2, limit: 10 },
      },
    ],
  }
  const remoteWatch = {
    sessionID: "shared",
    autofix: false,
    archiveOnMerge: false,
    pulls: [
      {
        url: "https://github.com/acme/repo/pull/22",
        repo: "acme/repo",
        number: 22,
        title: "remote title",
        branch: "feat/remote",
        status: "open",
        detail: "Review required",
        budget: { left: 2, limit: 10 },
      },
    ],
  }

  const handlers = new Map()
  const on = (server, method, handler) => handlers.set(`${server}:${method}`, handler)
  on("sidecar", "status", () => localWatch)
  on("https://linux.example", "status", () => remoteWatch)

  const tabs = [
    { id: "tab-local", kind: "session", title: "local", server: "sidecar", directory: "/work", sessionId: "shared", active: true },
    { id: "tab-remote", kind: "session", title: "remote", server: "https://linux.example", directory: "/work", sessionId: "shared", active: false },
  ]
  const servers = [
    { key: "sidecar", name: "Sidecar", state: "ready", isLocal: true, current: true },
    { key: "https://linux.example", name: "Linux", state: "ready", isLocal: false, current: false },
  ]

  const services = {
    Server: {
      OnEvent(prefix, options) {
        onEventPrefix = prefix
        onEventOptions = options
        return rpcEvents
      },
      RpcAsync(rpcId, method, input, options) {
        calls.push({ rpcId, method, input, options })
        const handler = handlers.get(`${options?.server ?? current}:${method}`)
        if (!handler) return Promise.resolve({ ok: false, status: 404, json: undefined, text: "not found", error: "not found" })
        const result = handler(input, options)
        if (result && result.response) return Promise.resolve(result.response)
        return Promise.resolve({ ok: true, status: 200, json: { output: result }, text: "" })
      },
      Connected: connected,
    },
    Servers: {
      List: () => servers,
      Current: () => current,
      Changed: serversChanged,
    },
    Tabs: {
      List: () => tabs,
      Changed: tabsChanged,
    },
    Toast: {
      Show(spec) {
        toasts.push(spec)
        return { Dismiss() {}, Update() {} }
      },
      Error(title, description) {
        toasts.push({ variant: "error", title, description })
      },
    },
    Notifications: {
      Notify(spec) {
        notifications.push(spec)
      },
    },
    System: {
      OpenExternal(url) {
        opened.push(url)
      },
    },
    Console: {
      Error(...args) {
        errors.push(args)
      },
    },
  }

  const ctx = {
    CreateSignal() {
      const base = signal()
      return {
        ...base,
        Version: () => watchVersion,
        Fire(...args) {
          watchVersion += 1
          base.Fire(...args)
        },
      }
    },
    GetService: (name) => services[name],
    Disposing: disposing,
    AddComposerPill(spec) {
      pill = spec
      return { Refresh() {}, Withdraw() {} }
    },
  }

  definition.setup(ctx)
  await settle()

  expect(onEventPrefix).toBe("rpc.pr-watch.")
  expect(onEventOptions).toEqual({ server: "*" })
  expect(calls.filter((call) => call.method === "status")).toEqual([
    { rpcId: "pr-watch", method: "status", input: { sessionID: "shared" }, options: { server: "sidecar", directory: "/work" } },
    {
      rpcId: "pr-watch",
      method: "status",
      input: { sessionID: "shared" },
      options: { server: "https://linux.example", directory: "/work" },
    },
  ])

  const view = () => pill.show({ sessionId: "shared", directory: "/work" })
  expect(view()?.label).toContain("#11")
  expect(view()?.label).toContain("Auto-fix off")
  // A restored background tab has status before the first navigation.
  current = "https://linux.example"
  expect(view()?.label).toContain("#22")
  expect(view()?.label).toContain("Auto-fix off")
  expect(view()?.title).toBe("remote title")

  on("https://linux.example", "configure", ({ autofix }) => ({ ...remoteWatch, autofix }))
  view().rows.find((row) => row.id === "autofix").run()
  await settle()
  const configureCall = calls.filter((call) => call.method === "configure").at(-1)
  expect(configureCall).toEqual({
    rpcId: "pr-watch",
    method: "configure",
    input: { sessionID: "shared", autofix: true },
    options: { server: "https://linux.example", directory: "/work" },
  })
  expect(view().rows.find((row) => row.id === "autofix").label).toBe("Auto-fix is on")
  expect(view()?.label).toContain("2/10 left")
  current = "sidecar"
  expect(view()?.label).toContain("#11")
  expect(view()?.label).toContain("Auto-fix off")

  current = "https://linux.example"
  const failure = {
    url: "https://github.com/acme/repo/pull/33",
    repo: "acme/repo",
    number: 33,
    title: "remote change",
    branch: "feat/failure",
    status: "failing",
    detail: "1 check failing",
    budget: { left: 9, limit: 10 },
    review: "Review required",
    conflict: true,
    checks: ["Passed", "Passed", "Passed", "Running", "Failed"].map((result, i) => ({ name: `job ${i}`, result })),
  }
  const updatedWatch = { ...remoteWatch, autofix: true, pulls: [...remoteWatch.pulls, failure] }
  // The host delivers the bus event payload under `data`.
  rpcEvents.Fire({
    type: "rpc.pr-watch.updated",
    serverId: "https://linux.example",
    data: { type: "rpc.pr-watch.updated", data: updatedWatch },
  })
  await settle()
  const multi = view()
  expect(multi.label).toContain("1 check failing")
  expect(multi.label).toContain("2/10 left")
  expect(multi.rows.filter((row) => row.label.startsWith("job")).map((row) => row.detail)).toEqual([
    "Failed",
    "Running",
    "Passed",
  ])
  expect(multi.rows.some((row) => row.label === "Merge conflict")).toBe(true)
  expect(multi.rows.some((row) => row.id === "https://github.com/acme/repo/pull/33:review")).toBe(true)
  multi.rows.find((row) => row.id === "https://github.com/acme/repo/pull/33").run()
  expect(opened.at(-1)).toBe("https://github.com/acme/repo/pull/33")

  const merged = { ...failure, status: "merged", detail: "merged" }
  rpcEvents.Fire({
    type: "rpc.pr-watch.updated",
    serverId: "https://linux.example",
    data: { ...updatedWatch, pulls: [remoteWatch.pulls[0], merged] },
  })
  rpcEvents.Fire({
    type: "rpc.pr-watch.changed",
    serverId: "https://linux.example",
    data: { type: "rpc.pr-watch.changed", data: { id: "change", sessionID: "shared", previous: "failing", pull: merged } },
  })
  rpcEvents.Fire({
    type: "rpc.pr-watch.notice",
    serverId: "https://linux.example",
    data: { type: "rpc.pr-watch.notice", data: { id: "notice-1", sessionID: "shared", text: "Auto-fix paused" } },
  })
  await settle()
  expect(view()?.rows.find((row) => row.id === "https://github.com/acme/repo/pull/33")?.detail).toBe("merged")
  expect(notifications).toEqual([
    {
      id: "change",
      title: "PR #33 merged",
      body: "remote change",
      sessionId: "shared",
      server: "https://linux.example",
    },
  ])
  expect(toasts).toEqual([{ title: "Auto-fix", description: "Auto-fix paused" }])

  // Failing calls surface a toast instead of crashing the window half.
  on("https://linux.example", "refresh", () => ({
    response: { ok: false, status: 503, json: undefined, text: "location loading", error: "location loading" },
  }))
  view().rows.find((row) => row.id === "refresh").run()
  await settle()
  expect(toasts.at(-1)).toEqual({
    variant: "error",
    title: "PR watch failed",
    description: "location loading",
  })
  expect(errors).toEqual([])

  disposing.Fire("reload")
  expect(task.flush).toBeDefined()
})
