// SPDX-License-Identifier: GPL-2.0-or-later

export class QuotaError extends Error {
    constructor(message, kind = null) {
        super(message);
        this.kind = kind;
    }
}

export function errorFromStatus(status) {
    if (status === 401 || status === 403)
        return new QuotaError('Login rejected. Log in again with Claude Code.', 'auth');
    if (status === 429)
        return new QuotaError('Too many requests, will try again later');
    return new QuotaError(`Usage API returned HTTP ${status}`);
}

export function parseUsage(json) {
    const windows = [];

    for (const [field, label, kind] of [['five_hour', '5-hour', 'session'], ['seven_day', '7-day', 'weekly']]) {
        const usage = json?.[field];
        if (typeof usage?.utilization !== 'number')
            continue;

        windows.push({
            label,
            kind,
            percent: usage.utilization,
            resetsAt: usage.resets_at ? Date.parse(usage.resets_at) : null,
        });
    }

    if (windows.length === 0)
        throw new QuotaError('Unexpected response from the usage API');
    return windows;
}

export function currentPercent(window, now = Date.now()) {
    if (window.resetsAt && window.resetsAt <= now)
        return 0;
    return window.percent;
}

export function panelValues(windows, metric, now = Date.now()) {
    const percentOf = kind => {
        const window = windows.find(w => w.kind === kind);
        return window ? currentPercent(window, now) : null;
    };
    const session = percentOf('session');
    const weekly = percentOf('weekly');

    switch (metric) {
    case 'weekly':
        return [weekly ?? session];
    case 'both':
        return [session, weekly].filter(v => v !== null);
    case 'highest':
        return [Math.max(...windows.map(w => currentPercent(w, now)))];
    default:
        return [session ?? weekly];
    }
}

export function sameReset(a, b) {
    if (!a || !b)
        return !a && !b;
    return Math.abs(a - b) < 5 * 60 * 1000;
}
