import { Platform } from 'react-native';
import { requireNativeModule } from 'expo-modules-core';

let nativeModule = null;
let loadError = null;

function getNative() {
    if (Platform.OS !== 'ios') return null;
    if (nativeModule) return nativeModule;
    if (loadError) return null;
    try {
        nativeModule = requireNativeModule('ExpoSceneWidget');
        return nativeModule;
    } catch (e) {
        loadError = e;
        return null;
    }
}

export function isSceneWidgetAvailable() {
    return !!getNative();
}

export default {
    isAvailable: () => !!getNative(),
    /**
     * Pushes the current Quick Scenes + backend connection info into the
     * shared App Group UserDefaults, then asks WidgetKit to redraw. Call
     * this any time scenes or adminUrl/haToken change (e.g. after login,
     * after editing Quick Scenes in the dashboard).
     * @param {{entity_id:string,name:string}[]} scenes
     * @param {string} adminUrl
     * @param {string} haToken
     */
    syncScenes: (scenes, adminUrl, haToken) => {
        const native = getNative();
        if (!native) return;
        try {
            native.syncScenes(JSON.stringify(scenes || []), String(adminUrl || ''), String(haToken || ''));
        } catch {
            // best-effort — widget just won't refresh until next successful sync
        }
    },
    /**
     * Saves a user-chosen picture into the App Group and returns "file:<name>.png".
     * The Lock Screen draws it as a single-color icon.
     */
    setShowNames: (show) => {
        const native = getNative();
        if (!native || typeof native.setShowNames !== 'function') return;
        try {
            native.setShowNames(!!show);
        } catch {
            // best-effort — the next scene sync writes it again
        }
    },
    saveWidgetIcon: (entityId, base64Png) => {
        const native = getNative();
        if (!native || typeof native.saveWidgetIcon !== 'function') return '';
        try {
            return native.saveWidgetIcon(String(entityId || ''), String(base64Png || '')) || '';
        } catch {
            return '';
        }
    },
};
