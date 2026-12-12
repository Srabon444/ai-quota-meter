// SPDX-License-Identifier: GPL-2.0-or-later

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Soup from 'gi://Soup?version=3.0';

import {QuotaError, errorFromStatus, parseUsage} from './usage.js';
import {isCancelled, validProxy} from './util.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');

const USAGE_URL = 'https://api.anthropic.com/api/oauth/usage';
const PROFILE_URL = 'https://api.anthropic.com/api/oauth/profile';

export class UsageClient {
    constructor(proxy) {
        this._session = new Soup.Session({timeout: 30, user_agent: 'ai-quota-meter'});
        this._invalidProxy = !!proxy && !validProxy(proxy);

        if (proxy && !this._invalidProxy)
            this._session.set_proxy_resolver(Gio.SimpleProxyResolver.new(proxy, null));
    }

    destroy() {
        this._session.abort();
        this._session = null;
    }

    async fetchUsage(credentials, cancellable) {
        if (this._invalidProxy)
            throw new QuotaError('The proxy URL in settings is not valid');

        return parseUsage(await this._getJson(USAGE_URL, credentials, cancellable));
    }

    async fetchEmail(credentials, cancellable) {
        try {
            const profile = await this._getJson(PROFILE_URL, credentials, cancellable);
            return profile.account?.email ?? null;
        } catch (e) {
            if (isCancelled(e))
                throw e;
            return null;
        }
    }

    async _getJson(url, credentials, cancellable) {
        const message = Soup.Message.new('GET', url);
        message.request_headers.append('Authorization', `Bearer ${credentials.token}`);
        message.request_headers.append('anthropic-beta', 'oauth-2025-04-20');

        let bytes;
        try {
            bytes = await this._session.send_and_read_async(message, GLib.PRIORITY_DEFAULT, cancellable);
        } catch (e) {
            if (isCancelled(e))
                throw e;
            throw new QuotaError(`Cannot reach the usage API: ${e.message}`, 'network');
        }

        if (message.status_code !== Soup.Status.OK)
            throw errorFromStatus(message.status_code);

        try {
            return JSON.parse(new TextDecoder().decode(bytes.get_data()));
        } catch {
            throw new QuotaError('Unexpected response from the usage API');
        }
    }
}
