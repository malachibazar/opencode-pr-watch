// PR Watch Desktop GUI (Psychoscript window half).
//
// Talks to the server part (src/index.ts) over its RPC `pr-watch`: `status` seeds each open
// tab's watch, while `updated`, `notice` and `changed` events keep the composer pill, toasts
// and notifications current. The host owns the pill and the popover frame; this half supplies
// the show model and the popover's content (`renderMenu`).

const plugin = require("@opencode/plugin");
const ui = require("@opencode/ui");
const format = require("./format");

const RPC_ID = "pr-watch";
const CHECKS_SHOWN = 3;

module.exports = plugin.defineWindow((ctx) => {
    const Server = ctx.GetService("Server");
    const Servers = ctx.GetService("Servers");
    const Tabs = ctx.GetService("Tabs");
    const Toast = ctx.GetService("Toast");
    const Notifications = ctx.GetService("Notifications");
    const System = ctx.GetService("System");
    const Popover = ctx.GetService("Popover");
    const Console = ctx.GetService("Console");

    // Fires whenever a watch changes so the pill and menu re-evaluate.
    const changed = ctx.CreateSignal();
    // key `${server}\n${sessionID}` -> Watch from the server RPC.
    const watches = new Map();
    // key -> directory learned from open tabs, for calls on watches learned through events.
    const directories = new Map();
    // key -> directory last seeded successfully, and keys with a status call in flight.
    const seeded = new Map();
    const seeding = new Set();
    // Server key -> last ServerInfo.state, so reconnects seed tabs again.
    const serverStates = new Map();
    const timers = new Set();
    let disposed = false;

    ctx.Disposing.Connect(() => {
        disposed = true;
        for (const handle of timers) {
            task.cancel(handle);
        }
        timers.clear();
    });

    const keyOf = (server, sessionID) => `${typeof server === "string" ? server : ""}\n${sessionID}`;

    function currentServer() {
        try {
            return Servers.Current() || "";
        } catch {
            return "";
        }
    }

    // RPC event payloads arrive either as the raw event data or wrapped in the bus payload.
    function eventData(payload) {
        if (payload === null || typeof payload !== "object") {
            return undefined;
        }
        if (typeof payload.sessionID === "string") {
            return payload;
        }
        if (payload.data !== null && typeof payload.data === "object") {
            return payload.data;
        }
        return payload;
    }

    function outputOf(res) {
        if (res === null || typeof res !== "object" || !res.ok) {
            return undefined;
        }
        const json = res.json;
        if (json === null || typeof json !== "object") {
            return undefined;
        }
        const out =
            json.output !== undefined
                ? json.output
                : json.data !== null && typeof json.data === "object" && json.data.output !== undefined
                  ? json.data.output
                  : json.data !== undefined
                    ? json.data
                    : json;
        if (out === null || typeof out !== "object" || typeof out.sessionID !== "string" || !Array.isArray(out.pulls)) {
            return undefined;
        }
        return out;
    }

    function requestOptions(server, directory) {
        const options = {};
        if (server) {
            options.server = server;
        }
        if (directory) {
            options.directory = directory;
        }
        return options;
    }

    async function rpc(server, method, input, directory) {
        try {
            const res = await Server.RpcAsync(RPC_ID, method, input, requestOptions(server, directory));
            return { res, watch: outputOf(res) };
        } catch (error) {
            return { error };
        }
    }

    function failureText(result) {
        if (result.error !== undefined) {
            return result.error instanceof Error ? result.error.message : String(result.error);
        }
        const res = result.res;
        if (!res) {
            return "no response";
        }
        return res.error || res.text || (res.status ? `HTTP ${res.status}` : "request failed");
    }

    function save(server, watch) {
        if (watch === null || typeof watch !== "object" || typeof watch.sessionID !== "string") {
            return;
        }
        const key = keyOf(server, watch.sessionID);
        watches.set(key, watch);
        changed.Fire();
    }

    function resetServer(server) {
        const prefix = `${server}\n`;
        for (const key of Array.from(seeded.keys())) {
            if (key.startsWith(prefix)) {
                seeded.delete(key);
            }
        }
        for (const key of Array.from(seeding)) {
            if (key.startsWith(prefix)) {
                seeding.delete(key);
            }
        }
    }

    function seed(server, sessionID, directory) {
        const key = keyOf(server, sessionID);
        directories.set(key, directory);
        if (seeded.get(key) === directory || seeding.has(key)) {
            return;
        }
        seeding.add(key);

        const attempt = (left) => {
            if (disposed) {
                seeding.delete(key);
                return;
            }
            task.spawn(async () => {
                const result = await rpc(server, "status", { sessionID }, directory);
                if (disposed) {
                    seeding.delete(key);
                    return;
                }
                if (result.watch) {
                    seeded.set(key, directory);
                    seeding.delete(key);
                    save(server, result.watch);
                    return;
                }
                // A location can answer rpc.unavailable while its plugins are loading.
                if (left > 0) {
                    const handle = task.delay(2, () => {
                        timers.delete(handle);
                        attempt(left - 1);
                    });
                    timers.add(handle);
                    return;
                }
                seeding.delete(key);
                Console.Error(`[pr-watch] status failed for ${sessionID} on ${server}:`, failureText(result));
            });
        };
        attempt(3);
    }

    function syncTabs() {
        if (disposed) {
            return;
        }
        let servers = [];
        try {
            servers = Servers.List() || [];
        } catch {
            servers = [];
        }
        const byKey = new Map();
        for (const server of servers) {
            if (!server || typeof server.key !== "string") {
                continue;
            }
            byKey.set(server.key, server);
            const previous = serverStates.get(server.key);
            if (previous !== undefined && previous !== "ready" && server.state === "ready") {
                resetServer(server.key);
            }
            serverStates.set(server.key, server.state);
        }
        for (const key of Array.from(serverStates.keys())) {
            if (!byKey.has(key)) {
                serverStates.delete(key);
            }
        }

        let tabs = [];
        try {
            tabs = Tabs.List() || [];
        } catch {
            tabs = [];
        }
        for (const tab of tabs) {
            if (!tab || tab.kind !== "session" || !tab.sessionId || !tab.directory) {
                continue;
            }
            const info = byKey.get(tab.server);
            if (info && info.state !== "ready") {
                continue;
            }
            seed(tab.server, tab.sessionId, tab.directory);
        }
    }

    // Pick the watch for a composer pill. The host's pill belongs to the window's active
    // server, so prefer that key; fall back to matching open tabs when no server is current.
    function resolve(props) {
        const sessionID = props && typeof props.sessionId === "string" ? props.sessionId : "";
        if (!sessionID) {
            return undefined;
        }
        const askedDirectory = props && typeof props.directory === "string" ? props.directory : "";
        const active = currentServer();
        if (active) {
            const key = keyOf(active, sessionID);
            const watch = watches.get(key);
            if (!watch) {
                return undefined;
            }
            return { server: active, sessionID, directory: askedDirectory || directories.get(key) || "", watch };
        }
        let tabs = [];
        try {
            tabs = Tabs.List() || [];
        } catch {
            tabs = [];
        }
        for (const tab of tabs) {
            if (!tab || tab.sessionId !== sessionID) {
                continue;
            }
            if (askedDirectory && tab.directory && tab.directory !== askedDirectory) {
                continue;
            }
            const key = keyOf(tab.server, sessionID);
            const watch = watches.get(key);
            if (watch) {
                return { server: tab.server, sessionID, directory: askedDirectory || tab.directory || "", watch };
            }
        }
        for (const [key, watch] of watches) {
            if (watch.sessionID !== sessionID) {
                continue;
            }
            const sep = key.indexOf("\n");
            const server = sep === -1 ? "" : key.slice(0, sep);
            const directory = askedDirectory || directories.get(key) || "";
            if (askedDirectory && directories.get(key) && directories.get(key) !== askedDirectory) {
                continue;
            }
            return { server, sessionID, directory, watch };
        }
        return undefined;
    }

    /**
     * One row of the pill's popover: a status icon (or its gap), a label and optional muted detail.
     * Rows with `run` are pressable buttons; rows without one are plain information.
     * @param {any} view
     * @param {{ id: string, label: string, icon?: string, tone?: string, detail?: string, run?: () => void }} row
     */
    function menuRow(view, row) {
        /** @type {Record<string, any>} */
        const props = { key: row.id, w: "full", minH: 28, gap: 8, align: "center", px: 8, py: 4, radius: 6 };
        /** @type {any[]} */
        const children = [];
        if (row.icon) {
            /** @type {Record<string, any>} */
            const icon = { key: "icon", size: 14 };
            if (row.tone) {
                icon.tone = row.tone;
            } else {
                icon.color = "icon-weak";
            }
            children.push(ui.icon(row.icon, icon));
        } else {
            children.push(ui.box({ key: "icon-gap", w: 14, shrink: true }));
        }
        children.push(
            ui.text(row.label, {
                key: "label",
                size: 13,
                lineHeight: 18,
                color: "text-chrome",
                grow: 1,
                shrink: true,
                minW: 0,
                truncate: true,
            }),
        );
        if (row.detail !== undefined && row.detail !== "") {
            const detail = String(row.detail);
            /** @type {Record<string, any>} */
            const detailProps = {
                key: "detail",
                size: 12,
                lineHeight: 16,
                color: "text-weak",
                noWrap: true,
                shrink: true,
                maxW: 130,
                truncate: true,
            };
            // Only longer details can be cut at `maxW`: name the full text on hover there.
            if (detail.length > 18) {
                detailProps.help = detail;
            }
            children.push(ui.text(detail, detailProps));
        }
        if (row.run) {
            props.role = "button";
            props.label = row.detail ? `${row.label}, ${row.detail}` : row.label;
            props.focusable = true;
            props.hover = "surface-hover";
            props.press = "surface-press";
            props.onPress = view.Handler(row.run);
        }
        return ui.row(props, children);
    }

    /**
     * @param {any} view
     * @param {any} pull
     * @param {() => void} open
     * @returns {any[]}
     */
    function checkRows(view, pull, open) {
        if (!pull.checks || !pull.checks.length) {
            return [];
        }
        const rank = (result) => format.ORDER.indexOf(format.checkState(result));
        const checks = [...pull.checks].sort((a, b) => rank(a.result) - rank(b.result));
        const rows = checks.slice(0, CHECKS_SHOWN).map(({ name, result }, i) => {
            const state = format.checkState(result);
            return menuRow(view, {
                id: `${pull.url}:check:${i}`,
                label: format.clip(name, 42),
                detail: result,
                icon: format.ICON[state],
                tone: format.TONE[state],
                run: open,
            });
        });
        if (checks.length > rows.length) {
            rows.push(menuRow(view, { id: `${pull.url}:checks`, label: "View all checks", run: open }));
        }
        return rows;
    }

    // Desktop opens a pill's popover only when the pill has `renderMenu`: the host ignores
    // `ComposerPillView.rows`, so a pill that returns only `rows` does nothing when clicked.
    /**
     * @param {any} view
     * @param {{ sessionId?: string, directory?: string }} props
     */
    function renderMenu(view, props) {
        const sessionID = props && typeof props.sessionId === "string" ? props.sessionId : "";
        const directory = props && typeof props.directory === "string" ? props.directory : "";
        return view.Memo("pulls-menu", `${sessionID}:${directory}:${changed.Version()}`, () => {
            const found = resolve({ sessionId: sessionID, directory });
            if (!found || !found.watch.pulls || found.watch.pulls.length === 0) {
                return null;
            }
            const { server, sessionID: sid, directory: dir, watch } = found;
            const pulls = [...watch.pulls].sort(format.byUrgency);
            const budget = format.remaining(pulls);

            const openLink = (url) => () => {
                Popover.Close();
                System.OpenExternal(url);
            };
            const runAction = (method, input) => () => {
                Popover.Close();
                task.spawn(async () => {
                    const result = await rpc(server, method, input, dir);
                    if (result.watch) {
                        save(server, result.watch);
                        return;
                    }
                    Toast.Show({
                        variant: "error",
                        title: "PR watch failed",
                        description: String(failureText(result)),
                    });
                });
            };

            /** @type {any[][]} */
            const groups = [];
            for (const pull of pulls) {
                const rows = [
                    menuRow(view, {
                        id: pull.url,
                        label: `#${pull.number} ${format.clip(pull.title, 40)}`,
                        icon: format.ICON[pull.status],
                        tone: format.TONE[pull.status],
                        detail: pull.detail,
                        run: openLink(pull.url),
                    }),
                ];
                if (format.active(pull)) {
                    if (pull.review && pull.review !== pull.detail) {
                        rows.push(
                            menuRow(view, {
                                id: `${pull.url}:review`,
                                label: "Reviews",
                                detail: pull.review,
                                icon: "comment",
                                run: openLink(pull.url),
                            }),
                        );
                    }
                    if (pull.conflict && pull.status !== "conflict") {
                        rows.push(
                            menuRow(view, {
                                id: `${pull.url}:conflict`,
                                label: "Merge conflict",
                                icon: "warning",
                                tone: "danger",
                                run: openLink(pull.url),
                            }),
                        );
                    }
                    if (pulls.length > 1 && watch.autofix && pull.budget) {
                        rows.push(
                            menuRow(view, {
                                id: `${pull.url}:budget`,
                                label: `#${pull.number} wake-ups left`,
                                detail: format.usage(pull.budget),
                            }),
                        );
                    }
                    rows.push(...checkRows(view, pull, openLink(`${pull.url}/checks`)));
                }
                groups.push(rows);
            }

            const actions = [
                menuRow(view, {
                    id: "autofix",
                    label: watch.autofix ? "Auto-fix is on" : "Turn on auto-fix",
                    detail:
                        budget && budget.left === 0
                            ? "Limit reached"
                            : watch.autofix && budget
                              ? `${format.usage(budget)} wake-ups left`
                              : undefined,
                    icon: watch.autofix ? "check" : "refresh",
                    tone: !watch.autofix
                        ? undefined
                        : budget && budget.left === 0
                          ? "danger"
                          : budget && budget.left <= 2
                            ? "warning"
                            : "success",
                    run: runAction("configure", { sessionID: sid, autofix: !watch.autofix }),
                }),
                menuRow(view, {
                    id: "archive",
                    label: "Auto-archive on merge or close",
                    icon: watch.archiveOnMerge ? "check" : "archive",
                    run: runAction("configure", { sessionID: sid, archiveOnMerge: !watch.archiveOnMerge }),
                }),
                menuRow(view, {
                    id: "refresh",
                    label: "Refresh now",
                    icon: "refresh",
                    run: runAction("refresh", { sessionID: sid }),
                }),
                ...pulls.map((pull) =>
                    menuRow(view, {
                        id: `dismiss:${pull.url}`,
                        label: `Dismiss #${pull.number}`,
                        icon: "close-small",
                        run: runAction("dismiss", { sessionID: sid, url: pull.url }),
                    }),
                ),
            ];

            /** @type {any[]} */
            const children = [];
            groups.forEach((rows, i) => {
                if (i > 0) {
                    children.push(ui.divider({ key: `divider:${i}`, w: "full", my: 2 }));
                }
                children.push(ui.col({ key: `pull-group:${pulls[i].url}`, w: "full", gap: 1 }, rows));
            });
            children.push(ui.divider({ key: "divider:actions", w: "full", my: 2 }));
            children.push(ui.col({ key: "actions", w: "full", gap: 1 }, actions));
            return ui.col({ key: "pulls-panel", w: "full", gap: 2, pad: 2 }, children);
        });
    }

    ctx.AddComposerPill({
        id: "pulls",
        show(props) {
            const found = resolve(props);
            if (!found) {
                return null;
            }
            const { watch } = found;
            if (!watch.pulls || watch.pulls.length === 0) {
                return null;
            }
            const pulls = [...watch.pulls].sort(format.byUrgency);
            const lead = pulls[0];
            const budget = format.remaining(pulls);
            const label = `${pulls.length === 1 ? `#${lead.number}` : `${pulls.length} PRs`} · ${lead.detail}`;
            const suffix = !watch.autofix
                ? "Auto-fix off"
                : budget
                  ? `⚡︎ ${format.usage(budget)} left`
                  : "Auto-fix on";
            return {
                icon: format.ICON[lead.status],
                tone: format.TONE[lead.status],
                label: format.active(lead) ? `${label} · ${suffix}` : label,
                title: pulls.length === 1 ? lead.title : "Pull requests",
            };
        },
        renderMenu,
    });

    // Keep background notifications and pills alive across every connected server.
    Server.OnEvent("rpc.pr-watch.", { server: "*" }).Connect((event) => {
        if (!event || typeof event.type !== "string") {
            return;
        }
        const data = eventData(event.data);
        if (!data || typeof data !== "object") {
            return;
        }
        const server = typeof event.serverId === "string" && event.serverId ? event.serverId : currentServer();
        if (event.type === "rpc.pr-watch.updated") {
            save(server, data);
            return;
        }
        if (event.type === "rpc.pr-watch.notice") {
            Toast.Show({ title: "Auto-fix", description: String(data.text === undefined ? "" : data.text) });
            return;
        }
        if (event.type === "rpc.pr-watch.changed") {
            const pull = data.pull;
            const notify = pull && format.NOTIFY[pull.status];
            const message = notify ? notify(pull) : undefined;
            if (!message) {
                return;
            }
            const spec = {
                id: data.id,
                title: message.title,
                body: pull.title,
                sessionId: data.sessionID,
                server,
            };
            if (message.variant === "error") {
                spec.variant = "error";
            }
            Notifications.Notify(spec);
        }
    });

    Tabs.Changed.Connect(syncTabs);
    Servers.Changed.Connect(syncTabs);
    if (Server.Connected) {
        Server.Connected.Connect((up) => {
            if (!up) {
                return;
            }
            const current = currentServer();
            if (current) {
                resetServer(current);
            }
            syncTabs();
        });
    }
    syncTabs();
});
