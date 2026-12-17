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

// Mirrors the `@opencode/ui` node builders the GUI uses, keeping props and children so tests can
// find rows and press them.
function fakeUi() {
  const box = (kind) => (props, children) => ({ kind, props: props || {}, children: children || [] })
  return {
    row: box("row"),
    col: box("col"),
    box: box("box"),
    divider: (props) => ({ kind: "divider", props: props || {}, children: [] }),
    spacer: (props) => ({ kind: "spacer", props: props || {}, children: [] }),
    text: (content, props) => ({ kind: "text", content, props: props || {}, children: [] }),
    icon: (name, props) => ({ kind: "icon", name, props: props || {}, children: [] }),
  }
}

function walk(node, out = []) {
  if (!node || typeof node !== "object") return out
  out.push(node)
  for (const child of node.children || []) walk(child, out)
  return out
}

function find(root, key) {
  return walk(root).find((node) => node.props && node.props.key === key)
}

// A menu row's label, detail and icon by the row's key.
function labelled(root, key) {
  const row = find(root, key)
  const children = (row && row.children) || []
  const text = (name) => {
    const node = children.find((child) => child.kind === "text" && child.props.key === name)
    return node ? node.content : undefined
  }
  const icon = children.find((child) => child.kind === "icon")
  return { row, label: text("label"), detail: text("detail"), icon: icon && icon.name, iconProps: icon && icon.props }
}

const menuView = {
  dark: false,
  reducedMotion: false,
  Memo: (_key, _version, build) => build(),
  Handler: (callback) => callback,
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

test("Psychoscript composer pill tracks local and remote sessions and opens its popover menu", async () => {
  const task = fakeTask()
  const format = loadCommonJs(join(root, "gui/format.js"), () => undefined, task)
  const definition = loadCommonJs(
    join(root, "gui/init.js"),
    (name) => {
      if (name === "@opencode/plugin") return { defineWindow: (setup) => ({ setup }) }
      if (name === "@opencode/ui") return fakeUi()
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
  let closed = 0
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
    Popover: {
      Close() {
        closed += 1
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
  const menu = () => pill.renderMenu(menuView, { sessionId: "shared", directory: "/work" })
  // Desktop opens a pill's popover only through `renderMenu`; `rows` alone does nothing.
  expect(typeof pill.renderMenu).toBe("function")
  expect(view()?.rows).toBeUndefined()
  expect(pill.renderMenu(menuView, { sessionId: "unknown", directory: "/work" })).toBeNull()

  expect(view()?.label).toContain("#11")
  expect(view()?.label).toContain("Auto-fix off")
  // A restored background tab has status before the first navigation.
  current = "https://linux.example"
  expect(view()?.label).toContain("#22")
  expect(view()?.label).toContain("Auto-fix off")
  expect(view()?.title).toBe("remote title")

  const before = menu()
  expect(labelled(before, "https://github.com/acme/repo/pull/22")).toMatchObject({
    label: "#22 remote title",
    detail: "Review required",
    icon: "branch",
  })
  expect(labelled(before, "autofix")).toMatchObject({ label: "Turn on auto-fix", icon: "refresh" })
  expect(labelled(before, "archive")).toMatchObject({ label: "Auto-archive on merge or close", icon: "archive" })

  on("https://linux.example", "configure", ({ autofix }) => ({ ...remoteWatch, autofix }))
  labelled(menu(), "autofix").row.props.onPress()
  expect(closed).toBe(1)
  await settle()
  const configureCall = calls.filter((call) => call.method === "configure").at(-1)
  expect(configureCall).toEqual({
    rpcId: "pr-watch",
    method: "configure",
    input: { sessionID: "shared", autofix: true },
    options: { server: "https://linux.example", directory: "/work" },
  })
  expect(view()?.label).toContain("2/10 left")
  expect(labelled(menu(), "autofix")).toMatchObject({
    label: "Auto-fix is on",
    detail: "2/10 wake-ups left",
    icon: "check",
  })
  expect(labelled(menu(), "autofix").iconProps.tone).toBe("warning")
  current = "sidecar"
  expect(view()?.label).toContain("#11")
  expect(view()?.label).toContain("Auto-fix off")
  expect(closed).toBe(1)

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

  const tree = menu()
  // The most urgent PR comes first, with its checks failures first and capped at three.
  expect(labelled(tree, failure.url)).toMatchObject({ label: "#33 remote change", detail: "1 check failing", icon: "circle-x" })
  const checks = ["0", "1", "2"].map((i) => labelled(tree, `${failure.url}:check:${i}`))
  expect(checks.map((check) => check.label)).toEqual(["job 4", "job 3", "job 0"])
  expect(checks.map((check) => check.detail)).toEqual(["Failed", "Running", "Passed"])
  expect(checks.map((check) => check.icon)).toEqual(["circle-x", "status-active", "circle-check"])
  expect(labelled(tree, `${failure.url}:checks`).label).toBe("View all checks")
  expect(labelled(tree, `${failure.url}:conflict`)).toMatchObject({ label: "Merge conflict", icon: "warning" })
  expect(labelled(tree, `${failure.url}:review`)).toMatchObject({ label: "Reviews", detail: "Review required", icon: "comment" })
  expect(labelled(tree, `${failure.url}:budget`)).toMatchObject({ label: "#33 wake-ups left", detail: "9/10" })
  expect(labelled(tree, `${failure.url}:budget`).row.props.onPress).toBeUndefined()

  labelled(tree, failure.url).row.props.onPress()
  expect(opened.at(-1)).toBe(failure.url)
  expect(closed).toBe(2)

  labelled(tree, `${failure.url}:check:0`).row.props.onPress()
  expect(opened.at(-1)).toBe(`${failure.url}/checks`)
  expect(closed).toBe(3)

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
  const afterMerge = menu()
  expect(labelled(afterMerge, failure.url).detail).toBe("merged")
  // A merged PR keeps only its header row: no review, conflict, check or budget rows.
  expect(labelled(afterMerge, failure.url).row.props.hover).toBe("surface-hover")
  expect(find(afterMerge, `${failure.url}:review`)).toBeUndefined()
  expect(find(afterMerge, `${failure.url}:checks`)).toBeUndefined()
  expect(find(afterMerge, `${failure.url}:budget`)).toBeUndefined()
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
  labelled(menu(), "refresh").row.props.onPress()
  expect(closed).toBe(4)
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
