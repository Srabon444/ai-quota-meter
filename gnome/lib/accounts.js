// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {isCancelled} from './util.js';

const CREDENTIALS_FILE = '.credentials.json';
const MAX_FILE_SIZE = 64 * 1024;

export function parseCredentials(text) {
    let oauth;
    try {
        oauth = JSON.parse(text).claudeAiOauth;
    } catch {
        return null;
    }

    if (typeof oauth?.accessToken !== 'string' || !oauth.accessToken.startsWith('sk-ant-'))
        return null;

    return {
        token: oauth.accessToken,
        expiresAt: oauth.expiresAt ?? null,
        plan: oauth.subscriptionType ?? null,
    };
}

async function readLogin(dir, cancellable) {
    const file = Gio.File.new_for_path(GLib.build_filenamev([dir, CREDENTIALS_FILE]));

    try {
        const info = await file.query_info_async('standard::type,standard::size,id::file',
            Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);
        if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_FILE_SIZE)
            return null;

        const [contents] = await file.load_contents_async(cancellable);
        const credentials = parseCredentials(new TextDecoder().decode(contents));
        if (!credentials)
            return null;

        return {credentials, fileId: info.get_attribute_string('id::file')};
    } catch (e) {
        if (isCancelled(e))
            throw e;
        return null;
    }
}

export async function readCredentials(dir, cancellable = null) {
    const login = await readLogin(dir, cancellable);
    return login?.credentials ?? null;
}

async function homeFolders(cancellable) {
    const home = GLib.get_home_dir();
    const folders = [];
    const links = [];

    const enumerator = await Gio.File.new_for_path(home).enumerate_children_async(
        'standard::name,standard::type,standard::is-symlink',
        Gio.FileQueryInfoFlags.NONE, GLib.PRIORITY_DEFAULT, cancellable);

    try {
        let infos;
        while ((infos = await enumerator.next_files_async(100, GLib.PRIORITY_DEFAULT, cancellable)).length) {
            for (const info of infos) {
                if (info.get_file_type() !== Gio.FileType.DIRECTORY)
                    continue;

                const path = GLib.build_filenamev([home, info.get_name()]);
                if (info.get_is_symlink())
                    links.push(path);
                else
                    folders.push(path);
            }
        }
    } finally {
        enumerator.close_async(GLib.PRIORITY_DEFAULT, null, null);
    }

    return [...folders.sort(), ...links.sort()];
}

export async function detectAccounts(manualFolders, autoDetect, cancellable = null) {
    const candidates = manualFolders.map(dir => ({dir, manual: true}));
    if (autoDetect) {
        for (const dir of await homeFolders(cancellable))
            candidates.push({dir, manual: false});
    }

    const accounts = [];
    const seen = new Set();

    for (const candidate of candidates) {
        if (!GLib.path_is_absolute(candidate.dir))
            continue;

        const dir = GLib.canonicalize_filename(candidate.dir, null);
        const login = await readLogin(dir, cancellable);
        const id = login?.fileId ?? dir;
        if (seen.has(id) || (!login && !candidate.manual))
            continue;

        seen.add(id);
        accounts.push({
            key: `claude:${dir}`,
            dir,
            manual: candidate.manual,
            valid: !!login,
        });
    }

    const rank = account => GLib.path_get_basename(account.dir) === '.claude' ? 0 : 1;
    return accounts.sort((a, b) => rank(a) - rank(b) || a.dir.localeCompare(b.dir));
}

export function credentialsPath(account) {
    return GLib.build_filenamev([account.dir, CREDENTIALS_FILE]);
}

export function defaultLabel(account) {
    const name = GLib.path_get_basename(account.dir).replace(/^\./, '');
    if (!name.startsWith('claude'))
        return name;
    return name.slice('claude'.length).replace(/^[-_.]+/, '') || 'default';
}

export function accountTitle(account, label, email) {
    return label || email || defaultLabel(account);
}
