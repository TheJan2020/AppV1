import { Platform, StyleSheet } from 'react-native';
import { CF } from './typography';
import { getLanguage } from './languageStore';

const CLASH_FACES = new Set(Object.values(CF));

const ARABIC_FACE_BY_CLASH = {
    [CF.extralight]: 'Cairo-Regular',
    [CF.light]: 'Cairo-Regular',
    [CF.regular]: 'Cairo-Regular',
    [CF.medium]: 'Cairo-Medium',
    [CF.semibold]: 'Cairo-SemiBold',
    [CF.bold]: 'Cairo-Bold',
};
const ARABIC_FACES = new Set(Object.values(ARABIC_FACE_BY_CLASH));

function faceForWeight(weight) {
    const w = String(weight ?? '').toLowerCase();
    if (w === '100' || w === '200' || w === 'ultralight' || w === 'extralight') return CF.extralight;
    if (w === '300' || w === 'light') return CF.light;
    if (w === '500' || w === 'medium') return CF.medium;
    if (w === '600' || w === 'semibold') return CF.semibold;
    if (
        w === '700' || w === '800' || w === '900'
        || w === 'bold' || w === 'heavy' || w === 'black'
    ) {
        return CF.bold;
    }
    return CF.regular;
}

/**
 * Ensure styles use Clash Display. Maps fontWeight → Clash face and strips
 * fontWeight so Android does not look for a non-existent weighted file.
 * Leaves explicit non-Clash families (e.g. monospace) untouched.
 */
export function resolveAppFontStyle(style, keepEnglish = false) {
    const arabic = getLanguage() === 'ar' && !keepEnglish;
    if (style == null || style === false) {
        return { fontFamily: arabic ? 'Cairo-Regular' : CF.regular };
    }

    const flat = StyleSheet.flatten(style) || {};
    const existing = flat.fontFamily;

    if (existing && !CLASH_FACES.has(existing) && !ARABIC_FACES.has(existing)) {
        return style;
    }

    const weightFace = faceForWeight(flat.fontWeight);
    const fontFamily = arabic
        ? (ARABIC_FACE_BY_CLASH[existing] || ARABIC_FACE_BY_CLASH[weightFace] || 'Cairo-Regular')
        : (existing && CLASH_FACES.has(existing) ? existing : weightFace);

    const next = { ...flat, fontFamily };
    delete next.fontWeight;
    // Clash and Cairo files are upright only. Android falls back to the system font if italic is set.
    if (arabic || Platform.OS === 'android') {
        delete next.fontStyle;
    }
    if (arabic) {
        if (next.textAlign === 'left') next.textAlign = 'right';
        else if (next.textAlign === 'right') next.textAlign = 'left';
        // Tracked English labels look broken once they are Arabic.
        if (next.letterSpacing > 0) next.letterSpacing = 0;
    }
    return next;
}
