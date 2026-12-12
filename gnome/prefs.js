// SPDX-License-Identifier: GPL-2.0-or-later

import Adw from 'gi://Adw';
import Gdk from 'gi://Gdk';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Gtk from 'gi://Gtk';

import {ExtensionPreferences} from 'resource:///org/gnome/Shell/Extensions/js/extensions/prefs.js';

import {accountTitle, detectAccounts, readCredentials} from './lib/accounts.js';
import {cleanText, readAccountConfig, shortPath, validColor, validProxy} from './lib/util.js';

Gio._promisify(Gtk.FileDialog.prototype, 'select_folder');

function switchRow(settings, key, title, subtitle = null) {
    const row = new Adw.SwitchRow({title, subtitle});
    settings.bind(key, row, 'active', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function spinRow(settings, key, title, lower, upper, step) {
    const row = Adw.SpinRow.new_with_range(lower, upper, step);
    row.title = title;
    settings.bind(key, row, 'value', Gio.SettingsBindFlags.DEFAULT);
    return row;
}

function comboRow(settings, key, title, options) {
    const values = Object.keys(options);
    const row = new Adw.ComboRow({
        title,
        model: Gtk.StringList.new(Object.values(options)),
        selected: values.indexOf(settings.get_string(key)),
    });
    row.connect('notify::selected', () => settings.set_string(key, values[row.selected]));
    return row;
}

function toHex(rgba) {
    const channels = [rgba.red, rgba.green, rgba.blue];
    return `#${channels.map(c => Math.round(c * 255).toString(16).padStart(2, '0')).join('')}`;
}

export default class AiQuotaMeterPreferences extends ExtensionPreferences {
    fillPreferencesWindow(window) {
        this._settings = this.getSettings();
        window.set_default_size(640, 720);

        window.add(this._accountsPage(window));
        window.add(this._displayPage());
        window.add(this._generalPage());
    }

    _accountsPage(window) {
        const settings = this._settings;
        const page = new Adw.PreferencesPage({title: 'Accounts', icon_name: 'system-users-symbolic'});

        const detection = new Adw.PreferencesGroup({
            description: 'Folders in your home folder that contain a Claude Code login are added automatically.',
        });
        detection.add(switchRow(settings, 'auto-detect', 'Find Accounts Automatically'));
        page.add(detection);

        const group = new Adw.PreferencesGroup({title: 'Accounts'});
        const addButton = new Gtk.Button({label: 'Add Folder…', css_classes: ['flat']});
        addButton.connect('clicked', () => this._addFolder(window).catch(console.error));
        group.set_header_suffix(addButton);
        page.add(group);

        let rows = [];
        let generation = 0;
        const showAccounts = async () => {
            const current = ++generation;
            const accounts = await detectAccounts(
                settings.get_strv('manual-folders'), settings.get_boolean('auto-detect'));
            const emails = await this._cachedEmails();
            if (current !== generation)
                return;

            rows.forEach(row => group.remove(row));
            rows = accounts.map(account => this._accountRow(account, emails[account.key]));
            if (rows.length === 0)
                rows.push(new Adw.ActionRow({title: 'No accounts found'}));
            rows.forEach(row => group.add(row));
        };

        const handlers = [
            settings.connect('changed::manual-folders', () => showAccounts().catch(console.error)),
            settings.connect('changed::auto-detect', () => showAccounts().catch(console.error)),
        ];
        window.connect('close-request', () => {
            handlers.forEach(id => settings.disconnect(id));
            return false;
        });

        showAccounts().catch(console.error);
        return page;
    }

    async _cachedEmails() {
        const path = GLib.build_filenamev([GLib.get_user_cache_dir(), 'ai-quota-meter', 'state.json']);
        try {
            const [contents] = await Gio.File.new_for_path(path).load_contents_async(null);
            const accounts = JSON.parse(new TextDecoder().decode(contents)).accounts ?? {};
            return Object.fromEntries(Object.entries(accounts).map(([key, saved]) => [key, saved.email]));
        } catch {
            return {};
        }
    }

    _saveAccountConfig(key, changes) {
        const config = readAccountConfig(this._settings);
        config[key] = {...config[key], ...changes};
        this._settings.set_string('account-config', JSON.stringify(config));
    }

    _accountRow(account, email) {
        const config = readAccountConfig(this._settings)[account.key] ?? {};
        const subtitle = [shortPath(account.dir)];
        if (!account.valid)
            subtitle.push('no login found');
        if (account.manual)
            subtitle.push('added manually');

        const row = new Adw.ExpanderRow({
            title: accountTitle(account, config.label, email),
            subtitle: subtitle.join(' · '),
            use_markup: false,
        });

        const enabled = new Gtk.Switch({active: config.enabled !== false, valign: Gtk.Align.CENTER});
        enabled.connect('notify::active', () =>
            this._saveAccountConfig(account.key, {enabled: enabled.active}));
        row.add_suffix(enabled);

        const name = new Adw.EntryRow({title: 'Name', text: config.label ?? '', show_apply_button: true});
        name.connect('apply', () => {
            name.text = cleanText(name.text, 40);
            this._saveAccountConfig(account.key, {label: name.text});
            row.title = accountTitle(account, name.text, email);
        });
        row.add_row(name);

        const label = new Adw.EntryRow({title: 'Panel Label', text: config.short ?? '', show_apply_button: true});
        label.connect('apply', () => {
            label.text = cleanText(label.text, 4);
            this._saveAccountConfig(account.key, {short: label.text});
        });
        row.add_row(label);

        row.add_row(this._colorRow(account, validColor(config.color)));

        const panel = new Adw.SwitchRow({title: 'Show in Top Bar', active: config.panel !== false});
        panel.connect('notify::active', () =>
            this._saveAccountConfig(account.key, {panel: panel.active}));
        row.add_row(panel);

        if (account.manual) {
            const removeButton = new Gtk.Button({
                label: 'Remove',
                valign: Gtk.Align.CENTER,
                css_classes: ['destructive-action'],
            });
            removeButton.connect('clicked', () => {
                const folders = this._settings.get_strv('manual-folders')
                    .filter(dir => GLib.canonicalize_filename(dir, null) !== account.dir);
                this._settings.set_strv('manual-folders', folders);
            });

            const removeRow = new Adw.ActionRow({title: 'Remove Folder'});
            removeRow.add_suffix(removeButton);
            row.add_row(removeRow);
        }

        return row;
    }

    _colorRow(account, color) {
        const row = new Adw.ActionRow({title: 'Panel Label Color', subtitle: color ? '' : 'Default'});

        const white = new Gdk.RGBA({red: 1, green: 1, blue: 1, alpha: 1});
        const rgba = new Gdk.RGBA();
        rgba.parse(color ?? '#ffffff');

        const button = new Gtk.ColorDialogButton({
            dialog: new Gtk.ColorDialog({with_alpha: false}),
            rgba,
            valign: Gtk.Align.CENTER,
        });
        const changedId = button.connect('notify::rgba', () => {
            this._saveAccountConfig(account.key, {color: toHex(button.rgba)});
            row.subtitle = '';
        });

        const resetButton = new Gtk.Button({
            icon_name: 'edit-undo-symbolic',
            tooltip_text: 'Use Default Color',
            valign: Gtk.Align.CENTER,
            css_classes: ['flat'],
        });
        resetButton.connect('clicked', () => {
            button.block_signal_handler(changedId);
            button.rgba = white;
            button.unblock_signal_handler(changedId);
            this._saveAccountConfig(account.key, {color: ''});
            row.subtitle = 'Default';
        });

        row.add_suffix(button);
        row.add_suffix(resetButton);
        return row;
    }

    async _addFolder(window) {
        const settings = this._settings;
        const dialog = new Gtk.FileDialog({
            title: 'Select an Account Folder',
            initial_folder: Gio.File.new_for_path(GLib.get_home_dir()),
        });

        let folder;
        try {
            folder = await dialog.select_folder(window, null);
        } catch {
            return;
        }

        const dir = GLib.canonicalize_filename(folder.get_path(), null);
        const folders = settings.get_strv('manual-folders');

        let message = 'Account added';
        if (folders.includes(dir))
            message = 'This folder is already added';
        else if (!await readCredentials(dir))
            message = 'No Claude Code login in this folder';
        else
            settings.set_strv('manual-folders', [...folders, dir]);

        window.add_toast(new Adw.Toast({title: message}));
    }

    _displayPage() {
        const settings = this._settings;
        const page = new Adw.PreferencesPage({
            title: 'Display',
            icon_name: 'preferences-desktop-display-symbolic',
        });

        const topBar = new Adw.PreferencesGroup({title: 'Top Bar'});
        topBar.add(comboRow(settings, 'display-mode', 'Show', {
            text: 'Percentage',
            bar: 'Bar',
            both: 'Bar and Percentage',
        }));
        topBar.add(comboRow(settings, 'panel-metric', 'Limit', {
            session: '5-Hour',
            weekly: 'Weekly',
            both: '5-Hour and Weekly',
            highest: 'Highest',
        }));
        topBar.add(comboRow(settings, 'panel-box', 'Position', {
            right: 'Right',
            center: 'Center',
            left: 'Left',
        }));
        topBar.add(switchRow(settings, 'show-icon', 'Show Icon'));
        topBar.add(switchRow(settings, 'show-labels', 'Show Account Labels',
            'Only shown when there is more than one account'));
        topBar.add(switchRow(settings, 'colorize', 'Color by Usage'));
        page.add(topBar);

        const levels = new Adw.PreferencesGroup({
            title: 'Levels',
            description: 'Usage turns yellow at the warning level and red at the critical level.',
        });
        levels.add(spinRow(settings, 'warn-threshold', 'Warning Level (%)', 1, 100, 1));
        levels.add(spinRow(settings, 'critical-threshold', 'Critical Level (%)', 1, 100, 1));
        page.add(levels);

        const menu = new Adw.PreferencesGroup({title: 'Menu'});
        menu.add(comboRow(settings, 'reset-format', 'Reset Time', {
            relative: 'Countdown',
            absolute: 'Clock Time',
            both: 'Countdown and Clock Time',
        }));
        page.add(menu);

        return page;
    }

    _generalPage() {
        const settings = this._settings;
        const page = new Adw.PreferencesPage({title: 'General', icon_name: 'preferences-system-symbolic'});

        const refresh = new Adw.PreferencesGroup({
            title: 'Refresh',
            description: 'Usage also updates when Claude Code renews its login.',
        });
        refresh.add(spinRow(settings, 'refresh-interval', 'Interval (Seconds)', 60, 3600, 30));
        page.add(refresh);

        const notifications = new Adw.PreferencesGroup({title: 'Notifications'});
        notifications.add(switchRow(settings, 'notify', 'High Usage', 'Once per limit window'));
        notifications.add(spinRow(settings, 'notify-threshold', 'Notification Level (%)', 1, 100, 1));
        notifications.add(switchRow(settings, 'notify-reset', 'Limit Reset',
            'After a high usage notification'));
        page.add(notifications);

        const network = new Adw.PreferencesGroup({
            title: 'Network',
            description: 'Leave the proxy empty to connect directly.',
        });
        const proxy = new Adw.EntryRow({
            title: 'Proxy URL',
            text: settings.get_string('proxy-url'),
            show_apply_button: true,
        });
        proxy.connect('apply', () => {
            const url = proxy.text.trim();
            if (url && !validProxy(url)) {
                proxy.add_css_class('error');
                return;
            }
            proxy.remove_css_class('error');
            settings.set_string('proxy-url', url);
        });
        network.add(proxy);
        page.add(network);

        return page;
    }
}
