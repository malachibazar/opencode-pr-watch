import type { Pull, PullStatus, Watch } from "./rpc.ts"

const danger = "var(--v2-state-fg-danger)"
const warning = "var(--v2-state-fg-warning)"
const success = "var(--v2-state-fg-success)"
const muted = "var(--v2-text-text-muted)"
const blue = "light-dark(#175cb5, #85baff)"

const states: Record<PullStatus, [string, string, string]> = {
  failing: ["Failed", "✕", danger],
  conflict: ["Conflict", "!", danger],
  changes: ["Changes", "↺", warning],
  pending: ["CI", "◷", warning],
  open: ["Open", "○", muted],
  draft: ["Draft", "✎", muted],
  ready: ["Ready", "✓", success],
  merged: ["Merged", "✓", muted],
  closed: ["Closed", "–", muted],
}

export const active = (pull: Pull) => pull.status !== "merged" && pull.status !== "closed"

export function remaining(pulls: readonly Pull[]) {
  let lowest: Pull["budget"]
  for (const { budget } of pulls.filter(active)) {
    if (budget && (!lowest || budget.left < lowest.left)) lowest = budget
  }
  return lowest
}

export const usage = (budget: NonNullable<Pull["budget"]>) => `${budget.left}/${budget.limit}`

// Desktop has no tab badge slot. Match its shell keys (which include a newline), never session titles.
export function tabRule(key: string, watch: Watch, lead: Pull) {
  const escaped = key.replace(/["\\\n\r\f]/g, (char) => `\\${char.charCodeAt(0).toString(16)} `)
  const [label, icon, color] = lead.status === "open" && /review/i.test(lead.detail)
    ? ["Review", "…", blue]
    : lead.detail === "Behind base branch" ? ["Behind", "↓", warning]
    : lead.detail === "Merge blocked" ? ["Blocked", "!", danger]
    : states[lead.status]
  const budget = remaining(watch.pulls)
  const left = budget?.left
  const tone = left === 0 ? danger : !watch.autofix ? muted : left !== undefined && left <= 2 ? warning : "var(--v2-text-text-base)"
  const fix = watch.autofix ? `⚡︎${budget ? usage(budget) : "On"}` : "Off"
  const compact = watch.autofix && budget ? `⚡︎${left}` : fix
  return `[data-titlebar-tab-slot][data-tab-key="${escaped}"] [data-titlebar-tab]:not([data-editing="true"]) {
    --pr-status: "${label}"; --pr-icon: "${icon}"; --pr-color: ${color};
    --pr-fix: ${active(lead) ? `"${fix}"` : "none"}; --pr-fix-color: ${tone};
    --pr-compact: ${active(lead) ? `"${compact}"` : "none"};
    --pr-space: ${active(lead) ? 0 : 20}px;
    @container (min-width: 96px) {
      & > [data-slot="tab-label"] { margin-inline-end: 0; max-width: 20%; }
      & > [data-slot="tab-link"] { --tab-title-fade-offset: 0px; }
    }
  }`
}

// Keep the host's close button and session activity indicator clear at the trailing edge.
export const tabStyles = `
@container (min-width: 96px) {
  [data-titlebar-tab]::before, [data-titlebar-tab]::after {
    order: 1;
    flex: none;
    pointer-events: none;
    font: 550 11px/16px system-ui;
    font-variant-numeric: tabular-nums;
    border-radius: 4px;
  }
  [data-titlebar-tab]::before {
    content: var(--pr-icon, none);
    color: var(--pr-color);
    background: color-mix(in srgb, currentColor 10%, transparent);
    padding-inline: 4px;
    margin-inline-end: var(--pr-space);
  }
  [data-titlebar-tab]::after {
    content: var(--pr-compact, none);
    color: var(--pr-fix-color);
    margin-inline-end: 20px;
  }
}
@container (96px <= width < 130px) {
  [data-titlebar-tab]::before {
    content: var(--pr-status, none);
    font-size: 0;
    padding: 0;
    width: 3px;
    height: 14px;
    background: var(--pr-color);
  }
}
@container (min-width: 170px) {
  [data-titlebar-tab]::after { content: var(--pr-fix, none); }
}
@container (min-width: 190px) {
  [data-titlebar-tab]::before { content: var(--pr-status, none); }
}`
