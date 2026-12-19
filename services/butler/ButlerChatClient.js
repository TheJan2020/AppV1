/**
 * WebSocket client for Butlerv1 backend `/chat` (Gemini text chat).
 *
 * Protocol:
 *   Client → Server:  {"type":"message","text":"..."}
 *                     {"type":"context","text":"..."}
 *                     {"type":"ping"}                         (keepalive)
 *   Server → Client:  {"type":"text","text":"..."}          (streaming chunk)
 *                     {"type":"turn_end"}                   (model finished)
 *                     {"type":"tool_call_started","name":"...","args":{}}
 *                     {"type":"tool_call_result","name":"...","result":{}}
 *                     {"type":"pong"}                         (keepalive ack)
 *                     {"type":"error","message":"..."}
 */
import { Platform } from 'react-native';
import {
    setAndroidChatMessageHandler,
    waitForAndroidChatRunner,
} from './androidChatBridge';

const KEEPALIVE_MS = 25000;

export class ButlerChatClient {
    constructor(wsBaseUrl) {
        this.wsBaseUrl = wsBaseUrl.replace(/\/$/, '');
        this.ws = null;
        this.listeners = {};
        this._keepaliveTimer = null;
        this._intentionalClose = false;
        this._android = false;
        this._androidOpen = false;
        this._bridge = null;
    }

    on(event, fn) {
        (this.listeners[event] ||= []).push(fn);
        return () => {
            this.listeners[event] = (this.listeners[event] || []).filter((f) => f !== fn);
        };
    }

    emit(event, ...args) {
        for (const fn of this.listeners[event] || []) fn(...args);
    }

    connect(timeoutMs = 15000) {
        const url = `${this.wsBaseUrl}/chat`;
        console.log('[ButlerChat] connecting', url);
        this._intentionalClose = false;
        if (Platform.OS === 'android') {
            return this._connectAndroid(url, timeoutMs);
        }
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (fn, arg) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                fn(arg);
            };

            // iOS needs a User-Agent or some proxies answer the socket with a
            // normal page. The same header on Android makes OkHttp get
            // "200 OK" instead of the WebSocket upgrade, so chat never opens.
            const ws = Platform.OS === 'ios'
                ? new WebSocket(url, undefined, {
                    headers: { 'User-Agent': 'PrimeWave-App/1.0' },
                })
                : new WebSocket(url);
            this.ws = ws;

            const timer = setTimeout(() => {
                try { this.ws?.close(); } catch (_) { /* ignore */ }
                finish(reject, new Error(
                    `Butler chat server did not answer in ${timeoutMs / 1000}s.`
                ));
            }, timeoutMs);

            ws.onopen = () => {
                console.log('[ButlerChat] connected');
                this._startKeepalive();
                this.emit('open');
                finish(resolve);
            };

            ws.onmessage = (ev) => {
                try {
                    const msg = JSON.parse(ev.data);
                    if (msg.type === 'pong') return;
                    this.emit('frame', msg);
                    if (msg.type) this.emit(msg.type, msg);
                } catch (e) {
                    console.warn('[ButlerChat] bad JSON frame', e);
                }
            };

            ws.onerror = () => {
                const err = new Error('Butler chat WebSocket error — is the backend running?');
                this.emit('error', err);
                finish(reject, err);
            };

            ws.onclose = (ev) => {
                this._stopKeepalive();
                console.log('[ButlerChat] closed', ev.code, ev.reason);
                this.emit('close', {
                    code: ev.code,
                    reason: ev.reason || '',
                    intentional: this._intentionalClose,
                });
                if (!settled) {
                    finish(reject, new Error(`Butler chat connection closed (${ev.code})`));
                }
            };
        });
    }

    _connectAndroid(url, timeoutMs) {
        this._android = true;
        this._androidOpen = false;
        return new Promise((resolve, reject) => {
            let settled = false;
            const finish = (fn, arg) => {
                if (settled) return;
                settled = true;
                clearTimeout(timer);
                fn(arg);
            };
            const timer = setTimeout(() => {
                finish(reject, new Error(
                    `Butler chat server did not answer in ${timeoutMs / 1000}s.`
                ));
            }, timeoutMs);

            setAndroidChatMessageHandler((raw) => {
                let msg;
                try { msg = JSON.parse(raw); } catch { return; }
                if (msg.t === 'open') {
                    console.log('[ButlerChat] connected');
                    this._androidOpen = true;
                    this._startKeepalive();
                    this.emit('open');
                    finish(resolve);
                    return;
                }
                if (msg.t === 'msg') {
                    try {
                        const frame = JSON.parse(msg.d);
                        if (frame.type === 'pong') return;
                        this.emit('frame', frame);
                        if (frame.type) this.emit(frame.type, frame);
                    } catch (e) {
                        console.warn('[ButlerChat] bad JSON frame', e);
                    }
                    return;
                }
                if (msg.t === 'error') {
                    const err = new Error('Butler chat WebSocket error — is the backend running?');
                    this.emit('error', err);
                    finish(reject, err);
                    return;
                }
                if (msg.t === 'close') {
                    this._androidOpen = false;
                    this._stopKeepalive();
                    console.log('[ButlerChat] closed', msg.code, msg.reason);
                    this.emit('close', {
                        code: msg.code,
                        reason: msg.reason || '',
                        intentional: this._intentionalClose,
                    });
                    if (!settled) {
                        finish(reject, new Error(`Butler chat connection closed (${msg.code})`));
                    }
                }
            });

            waitForAndroidChatRunner(timeoutMs).then((bridge) => {
                if (settled) return;
                this._bridge = bridge;
                bridge.connect(url);
            }).catch((err) => finish(reject, err));
        });
    }

    close() {
        this._intentionalClose = true;
        this._stopKeepalive();
        if (this._android) {
            this._androidOpen = false;
            try { this._bridge?.run('closeSocket();'); } catch (_) { /* ignore */ }
            setAndroidChatMessageHandler(null);
            return;
        }
        try { this.ws?.close(); } catch (_) { /* ignore */ }
        this.ws = null;
    }

    sendMessage(text) {
        this._send({ type: 'message', text });
    }

    sendContext(text) {
        this._send({ type: 'context', text });
    }

    _startKeepalive() {
        this._stopKeepalive();
        this._keepaliveTimer = setInterval(() => {
            this._send({ type: 'ping' });
        }, KEEPALIVE_MS);
    }

    _stopKeepalive() {
        if (this._keepaliveTimer) {
            clearInterval(this._keepaliveTimer);
            this._keepaliveTimer = null;
        }
    }

    _send(obj) {
        const payload = JSON.stringify(obj);
        if (this._android) {
            if (this._androidOpen && this._bridge) {
                this._bridge.run(`sendText(${JSON.stringify(payload)});`);
            } else {
                console.warn('[ButlerChat] send called but WS not open');
            }
            return;
        }
        if (this.ws?.readyState === WebSocket.OPEN) {
            this.ws.send(payload);
        } else {
            console.warn('[ButlerChat] send called but WS not open');
        }
    }

    get isConnected() {
        if (this._android) return this._androidOpen;
        return this.ws?.readyState === WebSocket.OPEN;
    }
}
