import { authFetch } from '../utils/authFetch';

export class FrigateService {
    constructor(baseUrl, username, password, adminUrl, haToken, haUrl) {
        this.baseUrl = (baseUrl || '').replace(/\/$/, '');
        this.username = username;
        this.password = password;
        this.adminUrl = adminUrl ? adminUrl.replace(/\/$/, '') : '';
        this.haUrl = haUrl ? String(haUrl).replace(/\/$/, '') : '';
        this.token = null;
        this.headers = {
            'Content-Type': 'application/json',
            ...(haToken ? { 'Authorization': `Bearer ${haToken}` } : {})
        };
        this.sessionCookie = null;
    }

    async login() {
        if (!this.username || !this.password) {
            return true;
        }

        try {
            const response = await fetch(`${this.baseUrl}/api/login`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ user: this.username, password: this.password })
            });

            if (!response.ok) {
                console.warn('Frigate login skipped:', response.status);
                return false;
            }

            const cookie = response.headers.get('set-cookie');
            if (cookie) {
                this.sessionCookie = cookie;
            }

            return true;
        } catch (error) {
            console.warn('Frigate login skipped:', error.message || error);
            return false;
        }
    }

    async ensureAuth() {
        return true;
    }

    async request(endpoint, options = {}) {
        let url = `${this.baseUrl}${endpoint}`;

        let response = await fetch(url, {
            ...options,
            headers: { ...this.headers, ...options.headers }
        });

        if (response.status === 401) {
            const loggedIn = await this.login();
            if (loggedIn) {
                response = await fetch(url, {
                    ...options,
                    headers: { ...this.headers, ...options.headers }
                });
            }
        }
        return response;
    }

    async getConfig() {
        try {
            if (!this.adminUrl) return null;
            const proxyUrl = this.adminUrl + '/api/frigate/config';
            const response = await authFetch(proxyUrl, {
                method: 'GET',
                headers: this.headers,
            });

            if (!response.ok) {
                console.warn('Frigate config unavailable:', response.status);
                return null;
            }

            const data = await response.json();
            if (data?.error && !data.cameras) return null;
            return data;
        } catch (error) {
            console.warn('Frigate config skipped:', error.message || error);
            return null;
        }
    }

    async getEvents(options = {}) {
        try {
            if (!this.adminUrl) return [];
            const params = new URLSearchParams();
            if (options.limit) params.append('limit', options.limit);
            else params.append('limit', 20);

            if (options.camera) params.append('camera', options.camera);
            if (options.label) params.append('label', options.label);
            if (options.before) params.append('before', options.before);
            if (options.after) params.append('after', options.after);
            if (options.has_clip) params.append('has_clip', 1);
            if (options.has_snapshot) params.append('has_snapshot', 1);
            if (options.include_thumbnails === 0) params.append('include_thumbnails', 0);

            const proxyUrl = this.adminUrl + `/api/frigate/events?${params.toString()}`;
            const response = await authFetch(proxyUrl, { headers: this.headers });
            if (!response.ok) return [];
            const data = await response.json();
            return Array.isArray(data) ? data : [];
        } catch (error) {
            console.warn('Frigate events skipped:', error.message || error);
            return [];
        }
    }

    getStreamUrl(cameraName) {
        const cam = encodeURIComponent(cameraName);
        return `${this.adminUrl}/api/frigate/stream/${cam}?fps=5&height=720&bbox=1`;
    }

    getSnapshotUrl(cameraName, { height } = {}) {
        const cam = encodeURIComponent(cameraName);
        const h = Number(height);
        const qs = Number.isFinite(h) && h > 0 ? `?h=${Math.round(h)}` : '';
        return `${this.adminUrl}/api/frigate/snapshot/${cam}${qs}`;
    }

    haCameraEntity(entityIdOrName) {
        const raw = String(entityIdOrName || '');
        return raw.startsWith('camera.') ? raw : `camera.${raw}`;
    }

    getHASnapshotUrl(entityIdOrName) {
        const entity = this.haCameraEntity(entityIdOrName);
        if (this.haUrl) return `${this.haUrl}/api/camera_proxy/${entity}`;
        return `${this.adminUrl}/api/ha-camera/${encodeURIComponent(entity)}`;
    }

    getHAStreamUrl(entityIdOrName) {
        const entity = this.haCameraEntity(entityIdOrName);
        if (!this.haUrl) return '';
        return `${this.haUrl}/api/camera_proxy_stream/${entity}`;
    }

    getAudioUrl(cameraName) {
        const url = `${this.adminUrl}/api/frigate/audio/${cameraName}`;
        return url;
    }

    async getRecordingSummary(cameraName) {
        try {
            if (!this.adminUrl) return [];
            const proxyUrl = this.adminUrl + `/api/frigate/recordings/${cameraName}/summary`;
            const response = await authFetch(proxyUrl, { headers: this.headers });
            if (!response.ok) return [];
            return await response.json();
        } catch (e) {
            console.warn('Frigate recordings skipped:', e.message || e);
            return [];
        }
    }

    getVodUrl(cameraName, start, end) {
        const proxyUrl = this.adminUrl + '/api/frigate/vod';
        return `${proxyUrl}/${cameraName}/start/${start}/end/${end}/index.m3u8`;
    }

    async ptzControl(cameraName, action) {
        try {
            const response = await this.request(`/api/${cameraName}/ptz`, {
                method: 'POST',
                body: JSON.stringify({ action: action })
            });
            return response.ok;
        } catch (error) {
            console.warn('PTZ skipped:', error.message || error);
            return false;
        }
    }

    getImageHeaders() {
        return this.getMediaHeaders();
    }

    /** Headers safe for Image/WebView GETs (no JSON Content-Type). */
    getMediaHeaders() {
        const headers = {};
        const auth = this.headers?.Authorization;
        if (auth) headers.Authorization = auth;
        if (this.sessionCookie) headers.Cookie = this.sessionCookie;
        return headers;
    }
}
