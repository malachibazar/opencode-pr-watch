import { expect, test } from "bun:test"
import { createMemo, createRoot, createSignal } from "solid-js"
import { ComposerPill, Style } from "@opencode/plugin/gui"
import plugin from "../src/gui.tsx"

test("local and remote sessions with the same ID keep their own PR status and actions", async () => {
  function server(id, number) {
    const listeners = new Map()
    const watch = {
      sessionID: "shared",
      autofix: false,
      archiveOnMerge: false,
      pulls: [{ number, title: id, detail: "Review required", status: "open", budget: { left: 2, limit: 10 } }],
    }
    const api = {
      status: async () => watch,
      configure: async ({ autofix }) => ({ ...watch, autofix }),
      events: {
        on(name, listener) {
          listeners.set(name, listener)
          return () => listeners.delete(name)
        },
      },
    }
    return { id, builtin: id === "sidecar", connected: true, client: { rpc: () => api }, watch, listeners }
  }

  const local = server("sidecar", 11)
  const remote = server("https://linux.example", 22)
  const session = (server) => ({
    id: "shared", key: `${server.id}\nshared`, tab: `${server.id}\n/tab`, server,
    location: { directory: "/work" }, directory: "/work",
  })
  const [tabs, setTabs] = createSignal([{ session: session(local), active: true }, { session: session(remote) }, {}])
  let pill, notification, styles
  const dispose = createRoot((dispose) => {
    plugin.setup({
      tabs: { list: tabs },
      servers: { list: () => [local.id, remote.id], get: (id) => [local, remote].find((s) => s.id === id) },
      attention: { notify: (value) => { notification = value } },
      add: (registry, value) => {
        if (registry === ComposerPill) pill = value
        if (registry === Style) styles = createMemo(value)
      },
    })
    return dispose
  })
  const view = (server) => pill.show({ session: session(server) })
  try {
    await Promise.resolve()
    expect(view(local)?.label).toContain("#11")
    // A restored background tab has status before the first navigation.
    expect(view(remote)?.label).toContain("#22")
    expect(view(remote)?.label).toContain("Auto-fix off")
    expect(styles()).toContain("Review")
    view(remote).rows.find((row) => row.id === "autofix").run()
    await Promise.resolve()
    expect(view(remote).rows.find((row) => row.id === "autofix").label).toBe("Auto-fix is on")
    expect(view(remote).label).toContain("2/10 left")
    expect(styles()).toContain("2/10")
    expect(view(local)?.label).toContain("#11")

    const failure = {
      ...remote.watch.pulls[0], number: 33, status: "failing", detail: "1 check failing",
      budget: { left: 9, limit: 10 }, review: "Review required", conflict: true,
      checks: ["Passed", "Passed", "Passed", "Running", "Failed"].map((result, i) => ({ name: `job ${i}`, result })),
    }
    remote.listeners.get("updated")({ data: { ...remote.watch, autofix: true, pulls: [...remote.watch.pulls, failure] } })
    const multi = view(remote)
    expect(multi.label).toContain("1 check failing")
    expect(multi.label).toContain("2/10 left")
    expect(multi.rows.filter((row) => row.label.startsWith("job")).map((row) => row.detail)).toEqual(["Failed", "Running", "Passed"])
    expect(multi.rows.some((row) => row.label === "Merge conflict")).toBe(true)

    const pull = { ...remote.watch.pulls[0], detail: "merged", status: "merged" }
    remote.listeners.get("updated")({ data: { ...remote.watch, pulls: [pull] } })
    remote.listeners.get("changed")({ data: { sessionID: "shared", pull, id: "change" } })
    expect(view(remote)?.label).toContain("merged")
    expect(styles()).not.toContain("2/10")
    expect(view(local)?.label).toContain("#11")
    expect(notification.session).toEqual({ server: remote.id, id: "shared" })
    setTabs([])
    expect(styles()).toBeUndefined()
  } finally {
    dispose()
  }
  expect(remote.listeners.size).toBe(0)
  expect(local.listeners.size).toBe(0)
})
