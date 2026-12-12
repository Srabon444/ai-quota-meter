// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {Indicator} from './indicator.js';
import {accountTitle, credentialsPath, defaultLabel, detectAccounts, readCredentials} from './lib/accounts.js';
import {UsageClient} from './lib/client.js';
import {QuotaError, currentPercent, sameReset} from './lib/usage.js';
import {cleanText, formatDuration, isCancelled, readAccountConfig, validColor} from './lib/util.js';

const CACHE_VERSION = 3;

function newState() {
    return {
        windows: null,
        fetchedAt: 0,
        attemptAt: 0,
        error: null,
        busy: false,
        pending: false,
        email: null,
        plan: null,
        notified: {},
    };
}

export default class AiQuotaMeterExtension extends Extension {
    enable() {
        this._settings = this.getSettings();
        this._accounts = null;
        this._states = new Map();
        this._monitors = new Map();
        this._cancellable = new Gio.Cancellable();
        this._client = new UsageClient(this._settings.get_string('proxy-url').trim());
        this._cacheFile = Gio.File.new_for_path(
            GLib.build_filenamev([GLib.get_user_cache_dir(), 'ai-quota-meter', 'state.json']));
        this._cacheWrite = Promise.resolve();

        this._addIndicator();

        this._settings.connectObject('changed', (_settings, key) => this._onSettingChanged(key), this);
        Gio.NetworkMonitor.get_default().connectObject('network-changed',
            (_monitor, available) => this._onNetworkChanged(available), this);

        this._loadCache().then(() => this.refresh(false));
        this._startTimer();
    }

    disable() {
        this._cancellable.cancel();
        this._stopTimer();

        if (this._updateId) {
            GLib.Source.remove(this._updateId);
            this._updateId = 0;
        }

        this._settings.disconnectObject(this);
        Gio.NetworkMonitor.get_default().disconnectObject(this);
        this._removeMonitors([...this._monitors.keys()]);

        this._client.destroy();
        this._indicator.destroy();

        this._client = null;
        this._indicator = null;
        this._cacheFile = null;
        this._cacheWrite = null;
        this._cancellable = null;
        this._monitors = null;
        this._states = null;
        this._accounts = null;
        this._settings = null;
    }

    async refresh(force) {
        if (!this._settings)
            return;

        await this._scan();
        this._refreshVisible(force);
    }

    _refreshVisible(force) {
        if (!this._settings)
            return;

        for (const account of this._visibleAccounts())
            this._refreshAccount(account, force);
        this._queueUpdate();
    }

    _addIndicator() {
        this._indicator = new Indicator(this, this._settings);
        Main.panel.addToStatusArea(this.uuid, this._indicator, 0, this._settings.get_string('panel-box'));
        this._indicator.update(this._entries());
    }

    _startTimer() {
        this._stopTimer();
        this._timerId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT,
            this._settings.get_int('refresh-interval'), () => {
                this.refresh(false);
                return GLib.SOURCE_CONTINUE;
            });
    }

    _stopTimer() {
        if (this._timerId) {
            GLib.Source.remove(this._timerId);
            this._timerId = 0;
        }
    }

    _queueUpdate() {
        if (this._updateId || !this._indicator)
            return;

        this._updateId = GLib.idle_add(GLib.PRIORITY_DEFAULT_IDLE, () => {
            this._updateId = 0;
            this._indicator.update(this._entries());
            return GLib.SOURCE_REMOVE;
        });
    }

    _onSettingChanged(key) {
        switch (key) {
        case 'refresh-interval':
            this._startTimer();
            break;
        case 'proxy-url':
            this._client.destroy();
            this._client = new UsageClient(this._settings.get_string('proxy-url').trim());
            this.refresh(true);
            break;
        case 'panel-box':
            this._indicator.destroy();
            this._addIndicator();
            break;
        case 'manual-folders':
        case 'auto-detect':
            this.refresh(false);
            break;
        case 'account-config':
            this._applyConfig();
            this._updateMonitors();
            this._refreshVisible(false);
            break;
        }
        this._queueUpdate();
    }

    _onNetworkChanged(available) {
        if (!available)
            return;

        for (const account of this._visibleAccounts()) {
            if (this._state(account).error?.kind === 'network')
                this._refreshAccount(account, true);
        }
    }

    _visibleAccounts() {
        return (this._accounts ?? []).filter(account => account.config.enabled);
    }

    _state(account) {
        if (!this._states.has(account.key))
            this._states.set(account.key, newState());
        return this._states.get(account.key);
    }

    _title(account) {
        return accountTitle(account, account.config.label, this._state(account).email);
    }

    _entries() {
        if (!this._accounts)
            return null;

        return this._visibleAccounts().map(account => ({
            account,
            state: this._state(account),
            title: this._title(account),
            shortLabel: account.config.short ||
                (account.config.label || defaultLabel(account)).charAt(0).toUpperCase(),
        }));
    }

    async _scan() {
        let accounts;
        try {
            accounts = await detectAccounts(
                this._settings.get_strv('manual-folders'),
                this._settings.get_boolean('auto-detect'),
                this._cancellable);
        } catch (e) {
            if (!isCancelled(e))
                console.warn(`AI Quota Meter: cannot look for accounts: ${e.message}`);
            return;
        }

        if (!this._settings)
            return;

        this._accounts = accounts;
        this._applyConfig();
        this._updateMonitors();
    }

    _applyConfig() {
        const config = readAccountConfig(this._settings);

        for (const account of this._accounts ?? []) {
            const saved = config[account.key] ?? {};
            account.config = {
                label: cleanText(saved.label, 40),
                short: cleanText(saved.short, 4),
                color: validColor(saved.color),
                enabled: saved.enabled !== false,
                panel: saved.panel !== false,
            };
        }
    }

    _updateMonitors() {
        const wanted = new Map(this._visibleAccounts().map(account => [credentialsPath(account), account.key]));
        this._removeMonitors([...this._monitors.keys()].filter(path => !wanted.has(path)));

        for (const [path, key] of wanted) {
            if (this._monitors.has(path))
                continue;

            const monitor = Gio.File.new_for_path(path).monitor_file(Gio.FileMonitorFlags.WATCH_MOVES, null);
            monitor.connectObject('changed', (_monitor, _file, _otherFile, event) =>
                this._onCredentialsChanged(key, event), this);
            this._monitors.set(path, monitor);
        }
    }

    _onCredentialsChanged(key, event) {
        const finished = [
            Gio.FileMonitorEvent.CHANGES_DONE_HINT,
            Gio.FileMonitorEvent.MOVED_IN,
            Gio.FileMonitorEvent.RENAMED,
            Gio.FileMonitorEvent.DELETED,
        ];
        const account = this._visibleAccounts().find(a => a.key === key);
        if (account && finished.includes(event))
            this._refreshAccount(account, true);
    }

    _removeMonitors(paths) {
        for (const path of paths) {
            const monitor = this._monitors.get(path);
            monitor.disconnectObject(this);
            monitor.cancel();
            this._monitors.delete(path);
        }
    }

    _isDue(state) {
        if (state.error?.kind === 'auth')
            return false;

        const interval = this._settings.get_int('refresh-interval') * 1000;
        return Date.now() - state.attemptAt >= interval - 5000;
    }

    async _refreshAccount(account, force) {
        const state = this._state(account);
        if (state.busy) {
            state.pending ||= force;
            return;
        }
        if (!force && !this._isDue(state))
            return;

        state.busy = true;
        state.attemptAt = Date.now();

        try {
            const credentials = await readCredentials(account.dir, this._cancellable);
            if (!credentials)
                throw new QuotaError('No Claude Code login in this folder.');
            if (credentials.expiresAt && credentials.expiresAt <= Date.now())
                throw new QuotaError('Token expired. Open Claude Code to renew it.');

            state.windows = await this._client.fetchUsage(credentials, this._cancellable);
            state.email ??= await this._client.fetchEmail(credentials, this._cancellable);
            state.plan = credentials.plan;
            state.fetchedAt = Date.now();
            state.error = null;

            this._notifyLimits(account, state);
            this._saveCache();
        } catch (e) {
            if (isCancelled(e))
                return;
            if (!(e instanceof QuotaError))
                console.error(e);
            state.error = e;
        } finally {
            state.busy = false;
        }

        if (state.pending) {
            state.pending = false;
            this._refreshAccount(account, true);
        }
        this._queueUpdate();
    }

    _notifyLimits(account, state) {
        const threshold = this._settings.get_int('notify-threshold');

        for (const window of state.windows) {
            const percent = Math.round(currentPercent(window));
            const notified = window.label in state.notified;
            const sameWindow = notified && sameReset(state.notified[window.label], window.resetsAt);

            if (percent >= threshold && !sameWindow && this._settings.get_boolean('notify')) {
                const details = window.resetsAt ? `Resets in ${formatDuration(window.resetsAt - Date.now())}` : '';
                Main.notify(`${this._title(account)}: ${window.label} usage at ${percent}%`, details);
                state.notified[window.label] = window.resetsAt;
            } else if (percent < threshold && notified) {
                delete state.notified[window.label];
                if (!sameWindow && this._settings.get_boolean('notify-reset'))
                    Main.notify(`${this._title(account)}: ${window.label} limit reset`, `Now at ${percent}%`);
            }
        }
    }

    async _loadCache() {
        let cache;
        try {
            const [contents] = await this._cacheFile.load_contents_async(this._cancellable);
            cache = JSON.parse(new TextDecoder().decode(contents));
        } catch {
            return;
        }

        if (!this._states || cache?.version !== CACHE_VERSION)
            return;

        for (const [key, saved] of Object.entries(cache.accounts))
            this._states.set(key, {...newState(), ...saved, attemptAt: saved.fetchedAt});
    }

    _saveCache() {
        const accounts = {};
        for (const [key, state] of this._states) {
            if (!state.windows)
                continue;
            const {windows, fetchedAt, email, plan, notified} = state;
            accounts[key] = {windows, fetchedAt, email, plan, notified};
        }

        const json = JSON.stringify({version: CACHE_VERSION, accounts});
        const file = this._cacheFile;
        this._cacheWrite = this._cacheWrite.then(() => this._writeCache(file, json));
    }

    async _writeCache(file, json) {
        try {
            await file.get_parent().make_directory_async(GLib.PRIORITY_DEFAULT, null);
        } catch (e) {
            if (!e.matches(Gio.IOErrorEnum, Gio.IOErrorEnum.EXISTS)) {
                console.warn(`AI Quota Meter: cannot create the cache folder: ${e.message}`);
                return;
            }
        }

        try {
            const bytes = new GLib.Bytes(new TextEncoder().encode(json));
            await file.replace_contents_bytes_async(bytes, null, false,
                Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION, null);
        } catch (e) {
            console.warn(`AI Quota Meter: cannot write the cache: ${e.message}`);
        }
    }
}
