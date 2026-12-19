/**
 * iOS flips the whole layout when Arabic is on (I18nManager RTL swaps left/right).
 * Android often keeps I18nManager LTR, so `left` and `start` stay on the left.
 * These helpers pin the leading edge the way iOS already does.
 */

import { I18nManager } from 'react-native';
import { getLanguage } from './languageStore';

export function isArabicLayout() {
    return getLanguage() === 'ar' || I18nManager.isRTL;
}

function nativeSwapsEdges() {
    return I18nManager.isRTL && I18nManager.doLeftAndRightSwapInRTL !== false;
}

/** Left in English. Right in Arabic, including Android when native RTL did not flip. */
export function leadingEdge(offset = 0) {
    if (!isArabicLayout() || nativeSwapsEdges()) return { left: offset };
    return { right: offset };
}

export function leadingPadding(amount) {
    if (!isArabicLayout() || nativeSwapsEdges()) return { paddingLeft: amount };
    return { paddingRight: amount };
}

export function leadingBorder(color = 'rgba(255,255,255,0.05)') {
    if (!isArabicLayout() || nativeSwapsEdges()) {
        return { borderRightWidth: 1, borderRightColor: color, borderLeftWidth: 0 };
    }
    return { borderLeftWidth: 1, borderLeftColor: color, borderRightWidth: 0 };
}
