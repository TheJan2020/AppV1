import { Platform } from 'react-native';
import * as Network from 'expo-network';
import { authFetch } from '../utils/authFetch';
import { currentDeviceLabel } from '../utils/deviceLabel';

let heartbeatInterval = null;
let currentAppState = 'foreground';
let cachedDevice = null;
let applicationModule;

function loadApplication() {
    if (applicationModule !== undefined) return applicationModule;
    try {
        applicationModule = require('expo-application');
    } catch {
        applicationModule = null;
    }
    return applicationModule;
}

async function getDeviceInfo() {
    if (cachedDevice) return cachedDevice;
    let deviceId = null;
    const Application = loadApplication();
    try {
        if (!Application) {
            deviceId = null;
        } else {
            deviceId = Platform.OS === 'ios'
                ? await Application.getIosIdForVendorAsync()
                : Application.getAndroidId();
        }
    } catch {
        deviceId = null;
    }
    cachedDevice = {
        deviceId,
        deviceName: currentDeviceLabel(),
        platform: Platform.OS,
    };
    return cachedDevice;
}

async function getLanIp() {
    try {
        const ip = await Network.getIpAddressAsync();
        const value = String(ip || '').trim();
        if (!value || value === '0.0.0.0') return null;
        return value;
    } catch {
        return null;
    }
}

async function sendHeartbeat(adminUrl, userId, userName) {
    if (!adminUrl || !userId) return;

    try {
        const device = await getDeviceInfo();
        const lanIp = await getLanIp();
        const url = `${adminUrl.replace(/\/$/, '')}/api/sessions/heartbeat`;

        await authFetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                userId,
                userName,
                deviceName: device.deviceName,
                deviceId: device.deviceId,
                platform: device.platform,
                lanIp,
                appState: currentAppState,
            }),
            timeoutMs: 5000,
        });
    } catch (e) {
        // Silent fail — heartbeat is best-effort
    }
}

export function startHeartbeat(adminUrl, userId, userName) {
    stopHeartbeat();

    // Send initial heartbeat immediately
    sendHeartbeat(adminUrl, userId, userName);

    // Then every 30 seconds
    heartbeatInterval = setInterval(() => {
        sendHeartbeat(adminUrl, userId, userName);
    }, 30000);
}

export function stopHeartbeat() {
    if (heartbeatInterval) {
        clearInterval(heartbeatInterval);
        heartbeatInterval = null;
    }
}

export function updateAppState(state) {
    currentAppState = state;
}
