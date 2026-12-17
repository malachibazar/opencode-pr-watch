import type { Pull, PullStatus } from "./rpc.ts"

// Desktop's tab strip has no plugin slot, but every tab shows its session's title. A mark in front of the title is the
// only way to put PR state on the tab itself, and the TUI tabs and session lists show it too.

/** Most urgent first: a session with several PRs is marked with its most urgent one. */
const ORDER: readonly PullStatus[] = ["failing", "conflict", "changes", "pending", "open", "draft", "ready", "merged", "closed"]

export const MARKS: Record<PullStatus, string> = {
  failing: "🔴",
  conflict: "🟠",
  changes: "💬",
  pending: "🟡",
  open: "🔵",
  draft: "⚪",
  ready: "🟢",
  merged: "🟣",
  closed: "⚫",
}

/** Shown after the status while auto-fix is on for an open PR. */
export const AUTOFIX = "⚡"

const terminal = (pull: Pull) => pull.status === "merged" || pull.status === "closed"

/** The mark for a session's PRs, or undefined when it has none. */
export function markOf(pulls: readonly Pull[], autofix: boolean) {
  const lead = [...pulls].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))[0]
  if (!lead) return undefined
  return MARKS[lead.status] + (autofix && !terminal(lead) ? AUTOFIX : "")
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const KNOWN = new RegExp(`^(?:${Object.values(MARKS).map(escape).join("|")})${escape(AUTOFIX)}?\\s*`, "u")

/** The title without a leading mark this plugin writes, such as one a fork copied from its parent. */
export const unmark = (title: string) => title.replace(KNOWN, "")

export const marked = (title: string, mark: string) => title === mark || title.startsWith(`${mark} `)

/**
 * The title with `mark` in front, or bare when `mark` is undefined. `previous` is the mark last applied: until there is
 * one, a leading emoji is the person's own and stays.
 */
export function retitle(title: string, previous: string | undefined, mark: string | undefined) {
  const base = previous ? unmark(title) : title
  return mark ? `${mark} ${base}`.trimEnd() : base
}
