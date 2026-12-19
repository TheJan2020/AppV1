import { useEffect, useRef, useState } from 'react';
import { Platform, View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * Android OkHttp reports "200 OK" for this chat socket and never upgrades.
 * A WebView uses the system browser stack, which completes the handshake.
 * iPhone keeps the native WebSocket and does not mount this view.
 */
const BRIDGE_HTML = `<!DOCTYPE html>
<html><head><meta charset="utf-8" /></head>
<body><script>
var ws = null;
var generation = 0;
function post(obj) {
  if (window.ReactNativeWebView) {
    window.ReactNativeWebView.postMessage(JSON.stringify(obj));
  }
}
function connect(url) {
  var mine = ++generation;
  try { if (ws) ws.close(); } catch (e) {}
  var socket = new WebSocket(url);
  ws = socket;
  socket.onopen = function() {
    if (mine !== generation) return;
    post({ t: 'open' });
  };
  socket.onmessage = function(ev) {
    if (mine !== generation) return;
    post({ t: 'msg', d: String(ev.data) });
  };
  socket.onerror = function() {
    if (mine !== generation) return;
    post({ t: 'error' });
  };
  socket.onclose = function(ev) {
    if (mine !== generation) return;
    post({ t: 'close', code: ev.code || 0, reason: ev.reason || '' });
  };
}
function sendText(text) {
  if (ws && ws.readyState === 1) ws.send(text);
}
function closeSocket() {
  try { if (ws) ws.close(); } catch (e) {}
}
</script></body></html>`;

let runner = null;
const waiters = [];
let messageHandler = null;

function setRunner(next) {
    runner = next;
    if (!next) return;
    const pending = waiters.splice(0);
    pending.forEach((fn) => fn(next));
}

export function waitForAndroidChatRunner(timeoutMs) {
    if (runner) return Promise.resolve(runner);
    return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
            const i = waiters.indexOf(onReady);
            if (i !== -1) waiters.splice(i, 1);
            reject(new Error('Android chat view was not ready'));
        }, timeoutMs);
        function onReady(next) {
            clearTimeout(timer);
            resolve(next);
        }
        waiters.push(onReady);
    });
}

export function setAndroidChatMessageHandler(fn) {
    messageHandler = fn;
}

export function AndroidChatHost() {
    const webRef = useRef(null);
    const pageReady = useRef(false);
    const pendingConnect = useRef('');
    const [targetUrl, setTargetUrl] = useState('');

    const baseUrl = targetUrl
        ? String(targetUrl)
            .replace(/^wss:/i, 'https:')
            .replace(/^ws:/i, 'http:')
            .replace(/\/chat\/?$/, '')
        : '';

    useEffect(() => {
        const api = {
            connect(url) {
                pendingConnect.current = url;
                if (pageReady.current && webRef.current) {
                    webRef.current.injectJavaScript(`connect(${JSON.stringify(url)});\ntrue;`);
                    return;
                }
                setTargetUrl(url);
            },
            run(js) {
                webRef.current?.injectJavaScript(`${js}\ntrue;`);
            },
        };
        setRunner(api);
        return () => {
            pageReady.current = false;
            setRunner(null);
        };
    }, []);

    if (Platform.OS !== 'android') return null;

    return (
        <View
            pointerEvents="none"
            collapsable={false}
            style={{ position: 'absolute', width: 8, height: 8, left: 0, top: 0 }}
        >
            {baseUrl ? (
                <WebView
                    ref={webRef}
                    source={{ html: BRIDGE_HTML, baseUrl }}
                    originWhitelist={['*']}
                    javaScriptEnabled
                    domStorageEnabled
                    onLoadEnd={() => {
                        pageReady.current = true;
                        const url = pendingConnect.current;
                        if (!url) return;
                        pendingConnect.current = '';
                        webRef.current?.injectJavaScript(`connect(${JSON.stringify(url)});\ntrue;`);
                    }}
                    onMessage={(event) => {
                        messageHandler?.(event?.nativeEvent?.data);
                    }}
                />
            ) : null}
        </View>
    );
}
