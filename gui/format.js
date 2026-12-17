// Pure display helpers shared by the PR Watch Psychoscript window half (`init.js`).

// Most urgent first: the pill shows the most urgent open PR.
const ORDER = ["failing", "conflict", "changes", "pending", "open", "draft", "ready", "merged", "closed"];
const byUrgency = (a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status);

const TONE = {
    failing: "danger",
    conflict: "danger",
    changes: "warning",
    pending: "warning",
    open: undefined,
    draft: undefined,
    ready: "success",
    merged: "success",
    closed: undefined,
};

const ICON = {
    failing: "circle-x",
    conflict: "warning",
    changes: "comment",
    pending: "status-active",
    open: "branch",
    draft: "edit",
    ready: "circle-check",
    merged: "check",
    closed: "circle-ban-sign",
};

const NOTIFY = {
    ready: (pull) => ({ title: `PR #${pull.number} is ready to merge` }),
    merged: (pull) => ({ title: `PR #${pull.number} merged` }),
    closed: (pull) => ({ title: `PR #${pull.number} closed` }),
    failing: (pull) => ({ title: `PR #${pull.number}: ${pull.detail}`, variant: "error" }),
    conflict: (pull) => ({ title: `PR #${pull.number} has merge conflicts`, variant: "error" }),
};

const active = (pull) => pull.status !== "merged" && pull.status !== "closed";

function remaining(pulls) {
    let lowest;
    for (const { budget } of pulls.filter(active)) {
        if (budget && (!lowest || budget.left < lowest.left)) lowest = budget;
    }
    return lowest;
}

const usage = (budget) => `${budget.left}/${budget.limit}`;

// The host sizes the pill's menu to its widest row, so long PR titles would stretch it across the window.
const clip = (text, max) => (text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text);

function checkState(result) {
    if (result === "Failed") return "failing";
    if (result === "Running") return "pending";
    if (result === "Passed") return "ready";
    return "closed";
}

module.exports = { ORDER, byUrgency, TONE, ICON, NOTIFY, active, remaining, usage, clip, checkState };
