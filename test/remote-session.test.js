import { expect, test } from "bun:test"
import { createRoot, createSignal } from "solid-js"
import plugin from "../src/gui.tsx"

test("local and remote sessions with the same ID keep their own PR status and actions", async () => {
  function server(id, number) {
    const listeners = new Map()
    const watch = {
      sessionID: "shared",
      autofix: false,
      archiveOnMerge: false,
      pulls: [{ number, title: id, detail: "open", status: "open" }],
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
  const session = (server) => ({ id: "shared", key: `${server.id}\nshared`, server, directory: "/work" })
  const [current, route] = createSignal(session(local))
  let pill, notification
  const dispose = createRoot((dispose) => {
    plugin.setup({
      sessions: { current },
      servers: { list: () => [local.id, remote.id], get: (id) => [local, remote].find((s) => s.id === id) },
      attention: { notify: (value) => { notification = value } },
      add: (_, value) => { pill = value },
    })
    return dispose
  })
  const view = (server) => pill.show({ session: session(server) })
  try {
    await Promise.resolve()
    expect(view(local)?.label).toContain("#11")
    route(session(remote))
    await Promise.resolve()
    expect(view(remote)?.label).toContain("#22")
    view(remote).rows.find((row) => row.id === "autofix").run()
    await Promise.resolve()
    expect(view(remote).rows.find((row) => row.id === "autofix").label).toBe("Auto-fix is on")
    expect(view(local)?.label).toContain("#11")

    const pull = { ...remote.watch.pulls[0], detail: "merged", status: "merged" }
    remote.listeners.get("updated")({ data: { ...remote.watch, pulls: [pull] } })
    remote.listeners.get("changed")({ data: { sessionID: "shared", pull, id: "change" } })
    expect(view(remote)?.label).toContain("merged")
    expect(view(local)?.label).toContain("#11")
    expect(notification.session).toEqual({ server: remote.id, id: "shared" })
  } finally {
    dispose()
  }
  expect(remote.listeners.size).toBe(0)
  expect(local.listeners.size).toBe(0)
})
