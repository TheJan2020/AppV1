import Constants from 'expo-constants';
import * as Device from 'expo-device';
import { Platform } from 'react-native';
// Intercom disabled for now.
// import { AppState, Platform } from 'react-native';
import { getAdminUrl, getHaToken } from '../utils/storage';
import * as SecureStore from 'expo-secure-store';
// Intercom disabled for now so push registration does not load the native call module.
// import IntercomCall from '../modules/expo-intercom-call';
const IntercomCall = {
    getVoipToken: () => '',
    isAvailable: () => false,
    reportIncoming: () => {},
    endCall: () => {},
    addListener: () => ({ remove() {} }),
};

const isExpoGo = Constants.appOwnership === 'expo'
    || Constants.executionEnvironment === 'storeClient';

let Notifications = null;
try {
    Notifications = require('expo-notifications');
    Notifications.setNotificationHandler({
        handleNotification: async (notification) => {
            const type = notification?.request?.content?.data?.type;
            const isIntercom = type === 'intercom';
            // Intercom disabled for now.
            // const event = notification?.request?.content?.data?.event;
            const level = notification?.request?.content?.data?.level;
            const isAlert = level === 'red' || level === 'yellow' || level === 'green'
                || notification?.request?.content?.data?.entity_notification === true;
            // const inApp = AppState.currentState === 'active';
            // const showIntercom = isIntercom && event === 'ringing' && !inApp;
            const showAlert = isAlert && !isIntercom;
            const showSystem = showAlert;
            return {
                shouldShowAlert: showSystem,
                shouldPlaySound: showSystem,
                shouldSetBadge: false,
                shouldShowBanner: showSystem,
                shouldShowList: showSystem,
            };
        },
    });
} catch {
    Notifications = null;
}

let lastExpoToken = '';
let nativeStarted = false;

async function getCurrentUserId() {
    try {
        const raw = await SecureStore.getItemAsync('logged_in_user');
        if (!raw) return '';
        const user = JSON.parse(raw);
        return String(user?.userId || user?.user_id || user?.id || '').trim();
    } catch {
        return '';
    }
}

let lastRegisteredKey = '';
let lastKnownUserId = '';
async function registerTokenWithBackend(token, voipToken) {
    const adminUrl = await getAdminUrl();
    // Intercom disabled for now.
    // const voip = String(voipToken || IntercomCall.getVoipToken() || '').trim();
    const voip = '';
    const expo = String(token || lastExpoToken || '').trim();
    const rowToken = expo || (voip ? `voip:${voip}` : '');
    if (!adminUrl || !rowToken) return;
    if (rowToken.startsWith('voip:') && lastExpoToken) return;
    const dedupeKey = `${rowToken}|${voip}`;
    if (dedupeKey === lastRegisteredKey) return;
    lastRegisteredKey = dedupeKey;
    const userId = await getCurrentUserId();
    if (userId) lastKnownUserId = userId;
    const haToken = await getHaToken().catch(() => '');
    const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
    const response = await fetch(`${base}api/notifications/register`, {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            ...(haToken ? { Authorization: `Bearer ${haToken}` } : {}),
        },
        body: JSON.stringify({
            token: rowToken,
            voipToken: voip || undefined,
            platform: Platform.OS,
            deviceName: Device.deviceName || Device.modelName || 'phone',
            userId,
        }),
    });
    console.log(`[Push] register status=${response.status} voip=${voip ? 'yes' : 'no'}`);
}

function maybeReportAndroidIncoming(data) {
    // Intercom disabled for now.
    return;
    // if (Platform.OS !== 'android') return;
    // if (!IntercomCall.isAvailable()) return;
    // if (data?.type !== 'intercom' || data?.event !== 'ringing') return;
    // if (AppState.currentState === 'active') return;
    // IntercomCall.reportIncoming(data.callId || '', data.label || 'Front door', data.audioId || '');
}

export function startNativeIncomingCalls() {
    // Intercom disabled for now.
    return;
    // if (nativeStarted) return;
    // nativeStarted = true;
    // IntercomCall.addListener('onVoipToken', ({ token } = {}) => {
    //     if (!token) return;
    //     registerTokenWithBackend(lastExpoToken || `voip:${token}`, token).catch(() => {});
    // });
    // if (!Notifications) return;
    // Notifications.addNotificationReceivedListener((notification) => {
    //     const data = notification?.request?.content?.data;
    //     maybeReportAndroidIncoming(data);
    //     if (data?.type === 'intercom' && (data.event === 'answered' || data.event === 'ended')) {
    //         const owner = String(data.answeredByUserId || '');
    //         if (data.event === 'answered' && owner && lastKnownUserId && owner === lastKnownUserId) return;
    //         IntercomCall.endCall(data.event === 'ended' ? 'remote' : 'answered');
    //     }
    // });
}

export async function registerForPushNotificationsAsync() {
    // Intercom disabled for now.
    // startNativeIncomingCalls();
    // const voipNow = IntercomCall.getVoipToken() || '';
    const voipNow = '';
    // if (voipNow) {
    //     registerTokenWithBackend(lastExpoToken || `voip:${voipNow}`, voipNow).catch(() => {});
    // }
    if (!Notifications) return voipNow || undefined;
    try {
        if (Platform.OS === 'android') {
            // Intercom disabled for now.
            // await Notifications.setNotificationChannelAsync('intercom', {
            //     name: 'Door intercom',
            //     importance: Notifications.AndroidImportance.MAX,
            //     vibrationPattern: [0, 800, 400, 800, 400, 800, 400, 800, 400, 800],
            //     sound: 'default',
            //     enableVibrate: true,
            //     lockscreenVisibility: Notifications.AndroidNotificationVisibility.PUBLIC,
            //     bypassDnd: true,
            // });
            await Notifications.setNotificationChannelAsync('default', {
                name: 'Notifications',
                importance: Notifications.AndroidImportance.HIGH,
            });
        }

        const { status: existing } = await Notifications.getPermissionsAsync();
        let finalStatus = existing;
        if (existing !== 'granted') {
            const { status } = await Notifications.requestPermissionsAsync({
                ios: {
                    allowAlert: true,
                    allowBadge: true,
                    allowSound: true,
                    allowAnnouncements: true,
                },
            });
            finalStatus = status;
        }
        if (finalStatus !== 'granted') {
            if (voipNow) await registerTokenWithBackend(`voip:${voipNow}`, voipNow);
            return undefined;
        }

        const projectId = Constants.expoConfig?.extra?.eas?.projectId;
        const tokenRes = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : {});
        const token = tokenRes?.data;
        if (token) {
            lastExpoToken = token;
            await registerTokenWithBackend(token, '');
            // Intercom disabled for now — do not poll the VoIP token.
            // if (Platform.OS === 'ios') {
            //     let tries = 0;
            //     const retry = setInterval(() => {
            //         tries += 1;
            //         const voip = IntercomCall.getVoipToken() || '';
            //         if (voip || tries >= 20) {
            //             clearInterval(retry);
            //             if (voip) registerTokenWithBackend(token, voip).catch(() => {});
            //         }
            //     }, 1000);
            // }
        }
        return token;
    } catch (err) {
        console.warn('[Push] register skipped:', err?.message || err);
        if (voipNow) registerTokenWithBackend(`voip:${voipNow}`, voipNow).catch(() => {});
        return undefined;
    }
}

export async function unregisterPushTokenAsync() {
    if (!Notifications) return;
    try {
        const projectId = Constants.expoConfig?.extra?.eas?.projectId;
        const tokenRes = await Notifications.getExpoPushTokenAsync(projectId ? { projectId } : {});
        const token = tokenRes?.data;
        const adminUrl = await getAdminUrl();
        if (!token || !adminUrl) return;
        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        await fetch(`${base}api/notifications/register?token=${encodeURIComponent(token)}`, {
            method: 'DELETE',
        });
    } catch (err) {
        console.warn('[Push] unregister skipped:', err?.message || err);
    }
}

export { isExpoGo };
