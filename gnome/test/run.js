// SPDX-License-Identifier: GPL-2.0-or-later

import GLib from 'gi://GLib';
import System from 'system';

import {defaultLabel, detectAccounts, parseCredentials, readCredentials} from '../lib/accounts.js';
import {currentPercent, errorFromStatus, panelValues, parseUsage, sameReset} from '../lib/usage.js';
import {cleanText, formatAgo, formatDuration, level, shortPath, validColor, validProxy} from '../lib/util.js';

const home = GLib.dir_make_tmp('aqm-test-XXXXXX');
GLib.setenv('HOME', home, true);

const tests = [];
const test = (name, fn) => tests.push({name, fn});

function equal(actual, expected) {
    const a = JSON.stringify(actual);
    const b = JSON.stringify(expected);
    if (a !== b)
        throw new Error(`expected ${b}, got ${a}`);
}

function throws(fn) {
    try {
        fn();
    } catch {
        return;
    }
    throw new Error('did not throw');
}

function writeFile(path, text) {
    GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o700);
    GLib.file_set_contents(path, text);
}

const RESPONSE_NOVEMBER = {
    five_hour: {utilization: 100.0, resets_at: '2026-11-17T18:09:59.892299+00:00'},
    seven_day: {utilization: 81.0, resets_at: '2026-11-20T16:59:59.892317+00:00'},
    seven_day_opus: null,
};

const RESPONSE_DECEMBER = {
    five_hour: {utilization: 9.0, resets_at: '2026-12-12T22:19:59.926754+00:00'},
    seven_day: {utilization: 84.0, resets_at: null},
    seven_day_opus: null,
    seven_day_sonnet: null,
    limits: [{kind: 'session', group: 'session', percent: 9, resets_at: null, scope: null}],
};

test('usage: both real response shapes', () => {
    const november = parseUsage(RESPONSE_NOVEMBER);
    equal(november.map(w => [w.label, w.kind, w.percent]), [['5-hour', 'session', 100], ['7-day', 'weekly', 81]]);
    equal(november[0].resetsAt, Date.parse('2026-11-17T18:09:59.892Z'));

    const december = parseUsage(RESPONSE_DECEMBER);
    equal(december.map(w => [w.kind, w.percent, w.resetsAt]), [
        ['session', 9, Date.parse('2026-12-12T22:19:59.926Z')],
        ['weekly', 84, null],
    ]);
});

test('usage: missing windows throw', () => {
    throws(() => parseUsage({error: {type: 'rate_limit_error'}}));
    throws(() => parseUsage({five_hour: {utilization: 'x'}}));
    throws(() => parseUsage(null));
    equal(parseUsage({seven_day: {utilization: 5}}).map(w => w.kind), ['weekly']);
});

test('current percent is 0 once the window has reset', () => {
    equal(currentPercent({percent: 80, resetsAt: 1000}, 999), 80);
    equal(currentPercent({percent: 80, resetsAt: 1000}, 1000), 0);
    equal(currentPercent({percent: 80, resetsAt: null}, 5000), 80);
});

test('panel values for each metric', () => {
    const windows = [
        {kind: 'session', percent: 10, resetsAt: null},
        {kind: 'weekly', percent: 50, resetsAt: null},
        {kind: 'weekly', percent: 70, resetsAt: 3000},
    ];
    equal(panelValues(windows, 'session', 2000), [10]);
    equal(panelValues(windows, 'weekly', 2000), [50]);
    equal(panelValues(windows, 'both', 2000), [10, 50]);
    equal(panelValues(windows, 'highest', 2000), [70]);
    equal(panelValues(windows, 'highest', 4000), [50]);
    equal(panelValues([windows[1]], 'session'), [50]);
    equal(panelValues([windows[0]], 'weekly'), [10]);
});

test('same reset allows a few minutes of jitter', () => {
    equal(sameReset(1000, 1400), true);
    equal(sameReset(1000, 1000 + 6 * 60 * 1000), false);
    equal(sameReset(null, null), true);
    equal(sameReset(null, 1000), false);
});

test('only 401 and 403 count as a rejected login', () => {
    equal([401, 403, 429, 500].map(s => errorFromStatus(s).kind), ['auth', 'auth', null, null]);
});

test('levels', () => {
    equal([0, 69, 70, 89, 90, 100].map(p => level(p, 70, 90)),
        ['ok', 'ok', 'warn', 'warn', 'critical', 'critical']);
});

test('durations', () => {
    equal(formatDuration(0), 'now');
    equal(formatDuration(30 * 1000), '1m');
    equal(formatDuration(125 * 60 * 1000), '2h 5m');
    equal(formatDuration(50 * 60 * 60 * 1000), '2d 2h');
    equal(formatAgo(1000, 30000), 'just now');
    equal(formatAgo(0, 5 * 60 * 1000), '5m ago');
});

test('text, paths, colors and proxies', () => {
    equal(cleanText('  a very long name that keeps going on and on  ', 20), 'a very long name tha');
    equal(cleanText('abc  ', 4), 'abc');
    equal(cleanText(42, 4), '');
    equal(shortPath(`${home}/.claude`), '~/.claude');
    equal(shortPath(`${home}x/.claude`), `${home}x/.claude`);
    equal(validColor('#FF8800'), '#ff8800');
    equal(['#f80', 'red', '#ff8800; x: y', null].map(validColor), [null, null, null, null]);
    equal(['http://localhost:8080', 'socks4a://proxy:1080', 'socks5://127.0.0.1:1080'].map(validProxy),
        [true, true, true]);
    equal(['localhost:8080', 'ftp://host', 'http://', ''].map(validProxy), [false, false, false, false]);
});

test('credentials', () => {
    const login = parseCredentials(JSON.stringify({
        claudeAiOauth: {accessToken: 'sk-ant-oat01-x', expiresAt: 123, subscriptionType: 'pro'},
    }));
    equal(login, {token: 'sk-ant-oat01-x', expiresAt: 123, plan: 'pro'});
    equal(parseCredentials('{'), null);
    equal(parseCredentials('{"claudeAiOauth":{"accessToken":"other-service-token"}}'), null);
    equal(parseCredentials('{"claudeAiOauth":{"accessToken":5}}'), null);
});

test('default label from the folder name', () => {
    equal(defaultLabel({dir: '/home/u/.claude'}), 'default');
    equal(defaultLabel({dir: '/home/u/.claude-personal'}), 'personal');
    equal(defaultLabel({dir: '/home/u/work'}), 'work');
});

test('detection: odd names, symlinks, manual folders, FIFO, other tokens', async () => {
    const login = JSON.stringify({claudeAiOauth: {accessToken: 'sk-ant-test'}});
    writeFile(`${home}/.claude/.credentials.json`, login);
    writeFile(`${home}/work-claude/.credentials.json`, login);
    writeFile(`${home}/project/.credentials.json`, '{"claudeAiOauth":{"accessToken":"not-claude"}}');
    writeFile(`${home}/notes/readme.txt`, 'x');
    GLib.mkdir_with_parents(`${home}/pipe`, 0o700);
    GLib.spawn_command_line_sync(`mkfifo ${home}/pipe/.credentials.json`);
    GLib.spawn_command_line_sync(`ln -s ${home}/.claude ${home}/link-claude`);

    const found = await detectAccounts([`${home}/empty`, 'relative/path'], true);
    equal(found.map(a => [shortPath(a.dir), a.manual, a.valid]), [
        ['~/.claude', false, true],
        ['~/empty', true, false],
        ['~/work-claude', false, true],
    ]);

    equal(await detectAccounts([], false), []);
    equal((await readCredentials(`${home}/work-claude`)).token, 'sk-ant-test');
    equal(await readCredentials(`${home}/pipe`), null);
});

const loop = new GLib.MainLoop(null, false);
let failed = 0;

(async () => {
    for (const {name, fn} of tests) {
        try {
            await fn();
            print(`ok   ${name}`);
        } catch (e) {
            failed++;
            print(`FAIL ${name}: ${e.message}`);
        }
    }
    print(`\n${tests.length - failed}/${tests.length} passed`);
    GLib.spawn_command_line_sync(`rm -rf ${home}`);
    loop.quit();
})();

loop.run();
System.exit(failed ? 1 : 0);
