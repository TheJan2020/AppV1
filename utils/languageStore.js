/**
 * Current app language. Kept separate so font and text code can read it
 * without importing React Native (that import cycle loops back into Text).
 */

let language = 'en';
const listeners = new Set();

export function getLanguage() {
    return language;
}

export function setLanguageValue(next) {
    const lang = next === 'ar' ? 'ar' : 'en';
    if (lang === language) return;
    language = lang;
    listeners.forEach((listener) => {
        try { listener(); } catch { /* ignore subscriber errors */ }
    });
}

export function subscribeLanguage(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
