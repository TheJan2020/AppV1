/**
 * English / Arabic preference.
 * Arabic turns on right-to-left layout, which React Native applies on the next launch.
 */

import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { getLanguage, setLanguageValue } from './languageStore';

const LANG_KEY = 'app_language';
const RTL_MARKER = 'app_language_rtl';

let applying = null;

async function reloadApp() {
    try {
        const { reloadAppAsync } = require('expo');
        await Promise.race([
            reloadAppAsync('language'),
            new Promise((_, reject) => {
                setTimeout(() => reject(new Error('reload timeout')), 4000);
            }),
        ]);
        return true;
    } catch (e) {
        console.log('[language] reloadAppAsync failed:', e?.message || e);
    }
    try {
        const { DevSettings } = require('react-native');
        if (typeof DevSettings?.reload === 'function') {
            DevSettings.reload();
            return true;
        }
    } catch (e) {
        console.log('[language] DevSettings.reload failed:', e?.message || e);
    }
    return false;
}

async function applyDirection(lang, { reload }) {
    const { I18nManager } = require('react-native');
    const wantRTL = lang === 'ar';
    I18nManager.allowRTL(true);
    if (I18nManager.isRTL === wantRTL) return false;
    I18nManager.forceRTL(wantRTL);
    if (!reload) {
        const marker = await AsyncStorage.getItem(RTL_MARKER);
        if (marker === lang) return false;
    }
    await AsyncStorage.setItem(RTL_MARKER, lang);
    // Android writes the RTL flag asynchronously. Reloading immediately
    // restarts JS before the flag is saved, so the layout stays left-to-right.
    if (Platform.OS === 'android') {
        await new Promise((resolve) => setTimeout(resolve, 400));
    }
    const reloaded = await reloadApp();
    return !reloaded;
}

export async function bootstrapLanguage() {
    let stored = 'en';
    try {
        const raw = await AsyncStorage.getItem(LANG_KEY);
        if (raw === 'ar' || raw === 'en') stored = raw;
    } catch {
        stored = 'en';
    }
    setLanguageValue(stored);
    const needsManualRestart = await applyDirection(stored, { reload: false });
    return { language: stored, needsManualRestart };
}

export async function setAppLanguage(next) {
    const lang = next === 'ar' ? 'ar' : 'en';
    if (applying) return applying;
    applying = (async () => {
        if (getLanguage() === lang) {
            const { I18nManager } = require('react-native');
            if (I18nManager.isRTL === (lang === 'ar')) return;
        }
        try {
            await AsyncStorage.setItem(LANG_KEY, lang);
        } catch {
            // Still switch for this session if storage fails.
        }
        setLanguageValue(lang);
        if (Platform.OS === 'android') {
            // iPhone's reload restarts at the logo. Android reload stays on
            // the current screen, so play the same splash, then open home.
            const { I18nManager } = require('react-native');
            I18nManager.allowRTL(true);
            I18nManager.forceRTL(lang === 'ar');
            try {
                await AsyncStorage.setItem(RTL_MARKER, lang);
            } catch {
                // Direction still follows the saved language on the next launch.
            }
            const { router } = require('expo-router');
            router.replace('/');
            return;
        }
        const needsManualRestart = await applyDirection(lang, { reload: true });
        if (needsManualRestart) {
            const { Alert } = require('react-native');
            Alert.alert(
                'Language',
                'Close and reopen the app to finish switching the layout direction.',
            );
        }
    })();
    try {
        await applying;
    } finally {
        applying = null;
    }
}
