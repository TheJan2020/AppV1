/**
 * App-wide Text wrapper — Clash Display in English, Cairo in Arabic.
 * Metro redirects react-native's Text module here.
 * Arabic mode translates string children (UI labels and Home Assistant names).
 */

import React from 'react';
import { Platform } from 'react-native';
import RealText from './rn-text-original';
import { resolveAppFontStyle } from './appFontStyle';
import { getLanguage } from './languageStore';
import { useTranslatedChildren, useTranslatedText } from './translate';

const ANDROID_TEXT = Platform.OS === 'android'
    ? { includeFontPadding: false, textAlignVertical: 'center' }
    : null;

const ARABIC_SCRIPT = /[\u0600-\u06FF]/;

function textOf(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(textOf).join('');
    return '';
}

const AppText = React.forwardRef(function AppText(props, ref) {
    const {
        style,
        children,
        disableTranslation = false,
        accessibilityLabel,
        ...rest
    } = props;
    const translatedChildren = useTranslatedChildren(children, !disableTranslation);
    const translatedLabel = useTranslatedText(
        typeof accessibilityLabel === 'string' ? accessibilityLabel : undefined,
        !disableTranslation,
    );
    const arabic = getLanguage() === 'ar';
    const content = textOf(translatedChildren);
    const arabicScript = ARABIC_SCRIPT.test(content);
    // Names, numbers, and other untranslated Latin stay left-to-right.
    // Forcing RTL on them reverses "Abdulmajeed", "16°C", and "13%".
    const keepEnglish = disableTranslation || (arabic && content.length > 0 && !arabicScript);
    return (
        <RealText
            {...rest}
            ref={ref}
            accessibilityLabel={typeof accessibilityLabel === 'string' ? translatedLabel : accessibilityLabel}
            style={[
                ANDROID_TEXT,
                resolveAppFontStyle(style, keepEnglish),
                arabic && arabicScript && !disableTranslation ? { writingDirection: 'rtl' } : null,
                keepEnglish ? { writingDirection: 'ltr' } : null,
            ]}
        >
            {translatedChildren}
        </RealText>
    );
});

AppText.displayName = 'Text';

export default AppText;
