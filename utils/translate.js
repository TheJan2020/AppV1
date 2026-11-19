/**
 * Arabic strings for the UI.
 *
 * Known labels come from the glossary immediately.
 * Other on-screen text — including Home Assistant room and device names —
 * is sent to Google Translate, cached on the phone, and filled in when ready.
 * MyMemory is the fallback if Google is unreachable.
 * Entity ids and commands sent back to Home Assistant are never translated.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { glossaryLookup } from './arGlossary';
import { getLanguage, subscribeLanguage } from './languageStore';
import { hasArabic, normalizeSource, shouldTranslate } from './translateRules';

const CACHE_KEY = 'app_ar_translation_cache_v1';
const BATCH_SIZE = 20;
const BATCH_DELAY_MS = 350;

const cache = new Map();
const pending = [];
const pendingSet = new Set();
const failed = new Set();
const listeners = new Set();

let revision = 0;
let timer = null;
let flushing = false;
let saveTimer = null;
let cacheLoaded = false;
let outageRetries = 0;

function emit() {
    revision += 1;
    listeners.forEach((listener) => {
        try { listener(); } catch { /* ignore */ }
    });
}

export function subscribeTranslations(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}

export function getTranslationRevision() {
    return revision;
}

export async function loadTranslationCache() {
    if (cacheLoaded) return;
    cacheLoaded = true;
    try {
        const raw = await AsyncStorage.getItem(CACHE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        const entries = parsed && typeof parsed === 'object' ? parsed : {};
        Object.keys(entries).forEach((key) => {
            const value = entries[key];
            if (typeof key === 'string' && typeof value === 'string' && value) {
                cache.set(key, value);
            }
        });
        if (cache.size) emit();
    } catch {
        // Ignore a damaged cache and translate again.
    }
}

function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
        saveTimer = null;
        const entries = {};
        const keys = Array.from(cache.keys());
        const start = Math.max(0, keys.length - 3000);
        for (let i = start; i < keys.length; i += 1) {
            entries[keys[i]] = cache.get(keys[i]);
        }
        AsyncStorage.setItem(CACHE_KEY, JSON.stringify(entries)).catch(() => {});
    }, 700);
}

function lookup(key) {
    const gloss = glossaryLookup(key);
    if (gloss != null) return gloss;
    if (cache.has(key)) return cache.get(key);
    return undefined;
}

export function peekTranslation(text) {
    if (typeof text !== 'string' || getLanguage() !== 'ar') return text;
    const key = normalizeSource(text);
    if (!key) return text;
    const translated = lookup(key);
    if (translated == null || translated === key) return text;
    const lead = text.match(/^\s*/)?.[0] || '';
    const tail = text.match(/\s*$/)?.[0] || '';
    return `${lead}${translated}${tail}`;
}

export function ensureTranslated(text) {
    if (getLanguage() !== 'ar' || typeof text !== 'string') return;
    const key = normalizeSource(text);
    if (!key || lookup(key) != null || pendingSet.has(key) || failed.has(key)) return;
    if (hasArabic(key) || !shouldTranslate(key)) return;
    pendingSet.add(key);
    pending.push(key);
    scheduleFlush();
}

function scheduleFlush() {
    if (timer || flushing) return;
    timer = setTimeout(() => {
        timer = null;
        flush().catch(() => {});
    }, BATCH_DELAY_MS);
}

function cleanTranslated(value) {
    if (typeof value !== 'string') return '';
    let text = value.replace(/\n+$/g, '').trim();
    text = text
        .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
        .replace(/&amp;/g, '&')
        .replace(/&quot;/g, '"')
        .replace(/&#39;|&apos;/g, "'")
        .replace(/&lt;/g, '<')
        .replace(/&gt;/g, '>');
    if (!text || /MYMEMORY WARNING/i.test(text) || /QUERY LENGTH LIMIT/i.test(text)) return '';
    return text;
}

async function googleBatch(texts) {
    const params = new URLSearchParams({
        client: 'gtx',
        sl: 'en',
        tl: 'ar',
        dt: 't',
        q: texts.join('\n'),
    });
    const res = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`);
    if (!res.ok) throw new Error(`translate ${res.status}`);
    const data = await res.json();
    const segments = Array.isArray(data?.[0]) ? data[0] : [];
    if (segments.length !== texts.length) {
        const out = [];
        for (const text of texts) {
            out.push(await googleOne(text));
        }
        return out;
    }
    return segments.map((seg) => cleanTranslated(seg?.[0]));
}

async function googleOne(text) {
    const params = new URLSearchParams({
        client: 'gtx',
        sl: 'en',
        tl: 'ar',
        dt: 't',
        q: text,
    });
    const res = await fetch(`https://translate.googleapis.com/translate_a/single?${params.toString()}`);
    if (!res.ok) throw new Error(`translate ${res.status}`);
    const data = await res.json();
    const segments = Array.isArray(data?.[0]) ? data[0] : [];
    return cleanTranslated(segments.map((seg) => seg?.[0] || '').join(''));
}

async function myMemoryOne(text) {
    const params = new URLSearchParams({
        q: text,
        langpair: 'en|ar',
        de: 'app@primewave.app',
    });
    const res = await fetch(`https://api.mymemory.translated.net/get?${params.toString()}`);
    if (!res.ok) throw new Error(`mymemory ${res.status}`);
    const json = await res.json();
    return cleanTranslated(json?.responseData?.translatedText);
}

async function translateBatch(texts) {
    try {
        return await googleBatch(texts);
    } catch {
        const out = [];
        for (const text of texts) {
            try {
                out.push(await googleOne(text));
            } catch {
                try {
                    out.push(await myMemoryOne(text));
                } catch {
                    out.push('');
                }
            }
        }
        return out;
    }
}

async function flush() {
    if (flushing) return;
    if (getLanguage() !== 'ar') {
        pending.length = 0;
        pendingSet.clear();
        return;
    }
    const batch = [];
    let chars = 0;
    while (pending.length && batch.length < BATCH_SIZE) {
        const next = pending[0];
        if (batch.length && chars + next.length > 1600) break;
        pending.shift();
        pendingSet.delete(next);
        batch.push(next);
        chars += next.length;
    }
    if (!batch.length) return;

    flushing = true;
    let translated = [];
    let requestFailed = false;
    try {
        translated = await translateBatch(batch);
    } catch {
        requestFailed = true;
        translated = [];
    }
    flushing = false;

    if (getLanguage() !== 'ar') return;

    const gotAny = translated.some((value) => !!value);
    if (requestFailed || !translated.length || !gotAny) {
        outageRetries += 1;
        if (outageRetries >= 3) {
            batch.forEach((key) => failed.add(key));
            pending.splice(0).forEach((key) => {
                pendingSet.delete(key);
                failed.add(key);
            });
            return;
        }
        batch.forEach((key) => {
            if (!pendingSet.has(key)) {
                pending.unshift(key);
                pendingSet.add(key);
            }
        });
        timer = setTimeout(() => {
            timer = null;
            flush().catch(() => {});
        }, 8000);
        return;
    }
    outageRetries = 0;

    let changed = false;
    batch.forEach((key, index) => {
        const value = translated[index];
        if (!value) {
            failed.add(key);
            return;
        }
        cache.set(key, value);
        changed = true;
    });
    if (changed) {
        emit();
        scheduleSave();
    }
    if (pending.length) scheduleFlush();
}

function walkStrings(node, visit) {
    if (typeof node === 'string') {
        visit(node);
        return;
    }
    if (Array.isArray(node)) {
        node.forEach((child) => walkStrings(child, visit));
    }
}

function stringSignature(node) {
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map(stringSignature).join('\u0001');
    return '';
}

function mapStrings(node, visit) {
    if (typeof node === 'string') return visit(node);
    if (Array.isArray(node)) return node.map((child) => mapStrings(child, visit));
    return node;
}

export function useTranslatedText(text, enabled = true) {
    const lang = useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
    useSyncExternalStore(subscribeTranslations, getTranslationRevision, getTranslationRevision);
    useEffect(() => {
        if (enabled && lang === 'ar' && typeof text === 'string') ensureTranslated(text);
    }, [enabled, lang, text]);
    if (!enabled || lang !== 'ar' || typeof text !== 'string') return text;
    return peekTranslation(text);
}

export function useTranslatedChildren(children, enabled = true) {
    const lang = useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
    useSyncExternalStore(subscribeTranslations, getTranslationRevision, getTranslationRevision);
    const signature = stringSignature(children);
    const childrenRef = useRef(children);
    childrenRef.current = children;
    useEffect(() => {
        if (enabled && lang === 'ar') walkStrings(childrenRef.current, ensureTranslated);
    }, [enabled, lang, signature]);
    if (!enabled || lang !== 'ar') return children;
    return mapStrings(children, peekTranslation);
}

export function translateNow(text) {
    if (typeof text !== 'string') return text;
    ensureTranslated(text);
    return peekTranslation(text);
}

export function installAlertTranslation() {
    const { Alert } = require('react-native');
    if (Alert.__primewaveTranslated) return;
    const original = Alert.alert.bind(Alert);
    Alert.alert = (title, message, buttons, options) => {
        const nextButtons = Array.isArray(buttons)
            ? buttons.map((button) => (
                button && typeof button.text === 'string'
                    ? { ...button, text: translateNow(button.text) }
                    : button
            ))
            : buttons;
        return original(
            typeof title === 'string' ? translateNow(title) : title,
            typeof message === 'string' ? translateNow(message) : message,
            nextButtons,
            options,
        );
    };
    Alert.__primewaveTranslated = true;
}
