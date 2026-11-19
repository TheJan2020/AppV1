/**
 * App-wide TextInput wrapper — Clash Display in English, Cairo in Arabic.
 * Metro redirects react-native's TextInput module here.
 * Placeholders are translated. The typed value is not.
 */

import React from 'react';
import RealTextInput from './rn-textinput-original';
import { resolveAppFontStyle } from './appFontStyle';
import { getLanguage } from './languageStore';
import { useTranslatedText } from './translate';

const LTR_KEYBOARDS = new Set([
    'email-address',
    'url',
    'numeric',
    'phone-pad',
    'number-pad',
    'decimal-pad',
    'numbers-and-punctuation',
]);

const AppTextInput = React.forwardRef(function AppTextInput(props, ref) {
    const { style, placeholder, ...rest } = props;
    const translatedPlaceholder = useTranslatedText(
        typeof placeholder === 'string' ? placeholder : undefined,
    );
    const arabic = getLanguage() === 'ar';
    const keepLtr = !!rest.secureTextEntry || LTR_KEYBOARDS.has(rest.keyboardType);
    const direction = arabic && !keepLtr
        ? { writingDirection: 'rtl', textAlign: 'right' }
        : null;
    return (
        <RealTextInput
            {...rest}
            ref={ref}
            placeholder={typeof placeholder === 'string' ? translatedPlaceholder : placeholder}
            style={[direction, resolveAppFontStyle(style)]}
        />
    );
});

AppTextInput.displayName = 'TextInput';

export default AppTextInput;
