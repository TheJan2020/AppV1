/**
 * Which on-screen strings are safe to send to a translator.
 * Entity ids, secrets, numbers, and times stay as-is.
 */

const ARABIC_RE = /[\u0600-\u06FF]/;
const ENTITY_ID_RE = /^[a-z][a-z0-9_]*\.[a-z0-9_]+$/i;
const TIME_RE = /^\d{1,2}:\d{2}(:\d{2})?(\s*[ap]m)?$/i;
const UNIT_RE = /^-?\d+(\.\d+)?\s*(%|°|°c|°f|c|f|k|m|km|w|kw|h|min|s|ms|px)$/i;
const NUMBER_RE = /^-?\d+([.,]\d+)?%?$/;
const VERSION_RE = /^v?\d+(\.\d+){1,3}$/i;
const SHORT_CODE_RE = /^[A-Z0-9]{1,3}$/;

export function normalizeSource(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
}

export function hasArabic(text) {
    return ARABIC_RE.test(text);
}

export function shouldTranslate(text) {
    const key = normalizeSource(text);
    if (!key) return false;
    if (key.length < 2 || key.length > 180) return false;
    if (hasArabic(key)) return false;
    if (!/[A-Za-z]/.test(key)) return false;
    if (ENTITY_ID_RE.test(key)) return false;
    if (TIME_RE.test(key) || UNIT_RE.test(key) || NUMBER_RE.test(key) || VERSION_RE.test(key)) return false;
    if (SHORT_CODE_RE.test(key)) return false;
    if (/^[^A-Za-z]*[cCfF]$/.test(key) && key.length <= 3) return false;
    if (/^[0-9a-f]{8,}$/i.test(key)) return false;
    if (/https?:\/\//i.test(key) || /^[\w.+-]+@[\w.-]+\.[a-z]{2,}$/i.test(key)) return false;
    if (/^(sk-|ghp_|AIza|Bearer\b|eyJ)/.test(key)) return false;
    // Long spaceless tokens are ids, paths, or keys — not labels.
    if (!/\s/.test(key) && key.length > 28) return false;
    if (/[\\/]/.test(key) && !/\s/.test(key)) return false;
    return true;
}
