// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

Gio._promisify(Gio.File.prototype, 'query_info_async');
Gio._promisify(Gio.File.prototype, 'load_contents_async');
Gio._promisify(Gio.File.prototype, 'enumerate_children_async');
Gio._promisify(Gio.File.prototype, 'make_directory_async');
Gio._promisify(Gio.File.prototype, 'replace_contents_bytes_async', 'replace_contents_finish');
Gio._promisify(Gio.FileEnumerator.prototype, 'next_files_async');

export function isCancelled(error) {
    return error instanceof GLib.Error && error.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED);
}

export function level(percent, warn, critical) {
    if (percent >= critical)
        return 'critical';
    if (percent >= warn)
        return 'warn';
    return 'ok';
}

export function formatDuration(ms) {
    if (ms <= 0)
        return 'now';

    const minutes = Math.floor(ms / 60000);
    const hours = Math.floor(minutes / 60);
    const days = Math.floor(hours / 24);

    if (days > 0)
        return `${days}d ${hours % 24}h`;
    if (hours > 0)
        return `${hours}h ${minutes % 60}m`;
    return `${Math.max(1, minutes)}m`;
}

export function formatAgo(timestamp, now = Date.now()) {
    if (now - timestamp < 60000)
        return 'just now';
    return `${formatDuration(now - timestamp)} ago`;
}

export function shortPath(path) {
    const home = GLib.get_home_dir();
    if (path === home || path.startsWith(`${home}/`))
        return `~${path.slice(home.length)}`;
    return path;
}

export function cleanText(value, maxLength) {
    if (typeof value !== 'string')
        return '';
    return value.trim().slice(0, maxLength).trim();
}

export function validColor(value) {
    if (typeof value !== 'string' || !/^#[0-9a-f]{6}$/i.test(value))
        return null;
    return value.toLowerCase();
}

export function validProxy(value) {
    try {
        const uri = GLib.Uri.parse(value, GLib.UriFlags.NONE);
        const schemes = ['http', 'https', 'socks', 'socks4', 'socks4a', 'socks5'];
        return schemes.includes(uri.get_scheme()) && !!uri.get_host();
    } catch {
        return false;
    }
}

export function readAccountConfig(settings) {
    try {
        const config = JSON.parse(settings.get_string('account-config'));
        return config && typeof config === 'object' ? config : {};
    } catch {
        return {};
    }
}
