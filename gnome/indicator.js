// SPDX-License-Identifier: GPL-2.0-or-later

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import GObject from 'gi://GObject';
import Pango from 'gi://Pango';
import St from 'gi://St';

import {formatTime} from 'resource:///org/gnome/shell/misc/dateUtils.js';
import * as PanelMenu from 'resource:///org/gnome/shell/ui/panelMenu.js';
import * as PopupMenu from 'resource:///org/gnome/shell/ui/popupMenu.js';

import {currentPercent, panelValues} from './lib/usage.js';
import {formatAgo, formatDuration, level, shortPath} from './lib/util.js';

const Bar = GObject.registerClass(
class Bar extends St.Widget {
    constructor(params, percent, levelName) {
        super({y_align: Clutter.ActorAlign.CENTER, ...params});

        this._percent = Math.min(100, Math.max(0, percent));
        this._fill = new St.Widget({style_class: `aqm-fill aqm-${levelName}`});
        this.add_child(this._fill);
    }

    vfunc_allocate(box) {
        this.set_allocation(box);

        const content = this.get_theme_node().get_content_box(box);
        const fillBox = content.copy();
        fillBox.x2 = content.x1 + Math.floor(content.get_width() * this._percent / 100);
        this._fill.allocate(fillBox);
    }
});

export const Indicator = GObject.registerClass(
class Indicator extends PanelMenu.Button {
    constructor(extension, settings) {
        super(0.0, 'AI Quota Meter');

        this._settings = settings;
        this._entries = null;

        const box = new St.BoxLayout({style_class: 'panel-status-menu-box'});
        this._icon = new St.Icon({
            gicon: Gio.icon_new_for_string(`${extension.path}/icons/aqm-symbolic.svg`),
            style_class: 'system-status-icon aqm-icon',
        });
        this._segments = new St.BoxLayout({style_class: 'aqm-segments'});
        box.add_child(this._icon);
        box.add_child(this._segments);
        this.add_child(box);

        this._accountsSection = new PopupMenu.PopupMenuSection();
        this.menu.addMenuItem(this._accountsSection);
        this.menu.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
        this.menu.addAction('Refresh Now', () => extension.refresh(true));
        this.menu.addAction('Settings', () => extension.openPreferences());

        this.menu.connect('open-state-changed', (_menu, open) => {
            if (open)
                this._updateMenu();
        });
    }

    update(entries) {
        this._entries = entries;
        this._updatePanel();
        if (this.menu.isOpen)
            this._updateMenu();
    }

    _level(percent) {
        return level(percent,
            this._settings.get_int('warn-threshold'),
            this._settings.get_int('critical-threshold'));
    }

    _updatePanel() {
        const mode = this._settings.get_string('display-mode');
        const metric = this._settings.get_string('panel-metric');
        const inPanel = (this._entries ?? []).filter(e => e.account.config.panel);
        const showLabels = this._settings.get_boolean('show-labels') && inPanel.length > 1;

        this._icon.visible = this._settings.get_boolean('show-icon') || inPanel.length === 0;
        this._segments.destroy_all_children();

        for (const {account, state, shortLabel} of inPanel) {
            const segment = new St.BoxLayout({style_class: 'aqm-segment'});
            if (state.error)
                segment.add_style_class_name('aqm-stale');

            if (showLabels) {
                segment.add_child(new St.Label({
                    text: shortLabel,
                    style_class: 'aqm-short',
                    style: account.config.color ? `color: ${account.config.color};` : null,
                    y_align: Clutter.ActorAlign.CENTER,
                }));
            }

            const values = state.windows ? panelValues(state.windows, metric) : [];
            const highest = Math.max(0, ...values.filter(v => v !== null));

            if (mode !== 'text')
                segment.add_child(new Bar({style_class: 'aqm-track aqm-panel'}, highest, this._level(highest)));

            if (mode !== 'bar') {
                let text = state.error ? '!' : '…';
                if (state.windows)
                    text = values.map(v => v === null ? '–' : `${Math.round(v)}%`).join('·');

                const label = new St.Label({text, style_class: 'aqm-pct', y_align: Clutter.ActorAlign.CENTER});
                if (state.windows && this._settings.get_boolean('colorize'))
                    label.add_style_class_name(`aqm-text-${this._level(highest)}`);
                segment.add_child(label);
            }

            this._segments.add_child(segment);
        }
    }

    _updateMenu() {
        this._accountsSection.removeAll();

        if (!this._entries?.length) {
            const text = this._entries ? 'No accounts found. Add a folder in Settings.' : 'Looking for accounts…';
            this._accountsSection.addMenuItem(new PopupMenu.PopupMenuItem(text, {reactive: false}));
            return;
        }

        this._entries.forEach((entry, index) => {
            if (index > 0)
                this._accountsSection.addMenuItem(new PopupMenu.PopupSeparatorMenuItem());
            this._accountsSection.addMenuItem(this._accountItem(entry));
        });
    }

    _accountItem({account, state, title}) {
        const now = Date.now();
        const item = new PopupMenu.PopupBaseMenuItem({reactive: false, can_focus: false});
        const card = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'aqm-card'});
        item.add_child(card);

        const header = new St.BoxLayout({style_class: 'aqm-card-header'});
        header.add_child(new St.Label({text: title, style_class: 'aqm-title'}));
        header.add_child(new St.Label({
            text: state.plan ? `Claude · ${state.plan}` : 'Claude',
            style_class: 'aqm-dim',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
        }));
        card.add_child(header);

        const details = new St.Label({
            text: [state.email, shortPath(account.dir)].filter(v => v && v !== title).join(' · '),
            style_class: 'aqm-dim',
        });
        details.clutter_text.ellipsize = Pango.EllipsizeMode.MIDDLE;
        card.add_child(details);

        for (const window of state.windows ?? []) {
            const percent = currentPercent(window, now);
            const levelName = this._level(percent);

            const row = new St.BoxLayout();
            row.add_child(new St.Label({text: window.label}));
            row.add_child(new St.Label({
                text: `${Math.round(percent)}%`,
                style_class: `aqm-window-percent aqm-text-${levelName}`,
                x_expand: true,
                x_align: Clutter.ActorAlign.END,
            }));
            card.add_child(row);

            card.add_child(new Bar({style_class: 'aqm-track', x_expand: true}, percent, levelName));

            if (window.resetsAt)
                card.add_child(new St.Label({text: this._resetText(window.resetsAt, now), style_class: 'aqm-dim'}));
        }

        if (state.error)
            card.add_child(this._errorRow(state.error.message));

        let status = state.busy ? 'Loading…' : 'No data yet';
        if (state.fetchedAt)
            status = `Updated ${formatAgo(state.fetchedAt, now)}`;
        card.add_child(new St.Label({text: status, style_class: 'aqm-dim'}));

        return item;
    }

    _errorRow(message) {
        const row = new St.BoxLayout({style_class: 'aqm-error'});
        row.add_child(new St.Icon({icon_name: 'dialog-warning-symbolic', style_class: 'aqm-error-icon'}));

        const label = new St.Label({text: message, y_align: Clutter.ActorAlign.CENTER});
        label.clutter_text.line_wrap = true;
        row.add_child(label);
        return row;
    }

    _resetText(resetsAt, now) {
        if (resetsAt <= now)
            return 'Reset, waiting for new data';

        const date = new Date(resetsAt);
        let clock = formatTime(date, {timeOnly: true}).trim();
        if (date.toDateString() !== new Date(now).toDateString()) {
            const weekday = GLib.DateTime.new_from_unix_local(Math.floor(resetsAt / 1000)).format('%a');
            clock = `${weekday} ${clock}`;
        }

        const countdown = `Resets in ${formatDuration(resetsAt - now)}`;
        switch (this._settings.get_string('reset-format')) {
        case 'relative':
            return countdown;
        case 'absolute':
            return `Resets ${clock}`;
        default:
            return `${countdown} (${clock})`;
        }
    }
});
