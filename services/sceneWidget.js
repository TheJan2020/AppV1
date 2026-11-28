import { AppState, Platform } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import SceneWidget from '../modules/expo-scene-widget';
import { getAdminUrl, getHaToken, getHaUrl } from '../utils/storage';

export const MAX_WIDGET_CONTROLS = 4;
const MAX_QUICK_SCENES = MAX_WIDGET_CONTROLS;
const SELECTION_KEY = 'pw.widget.sceneIds';
const ICONS_KEY = 'pw.widget.icons';
const SHOW_NAMES_KEY = 'pw.widget.showNames';

/** SF Symbols the Lock Screen can draw. Empty id keeps the automatic icon. */
export const WIDGET_ICON_CHOICES = [
    { id: '', label: 'Auto' },
    { id: 'door.garage.closed', label: 'Garage' },
    { id: 'lightbulb.fill', label: 'Light' },
    { id: 'curtains.closed', label: 'Curtains' },
    { id: 'lock.fill', label: 'Lock' },
    { id: 'moon.fill', label: 'Night' },
    { id: 'sun.max.fill', label: 'Day' },
    { id: 'sparkles', label: 'Scene' },
    { id: 'bolt.fill', label: 'Power' },
    { id: 'fan.fill', label: 'Fan' },
    { id: 'tv.fill', label: 'TV' },
    { id: 'speaker.wave.2.fill', label: 'Sound' },
    { id: 'drop.fill', label: 'Water' },
    { id: 'thermometer.medium', label: 'Climate' },
    { id: 'house.fill', label: 'Home' },
];

const WIDGET_CONTROL_LABELS = {
    light: 'Light',
    switch: 'Switch',
    cover: 'Cover',
    fan: 'Fan',
    lock: 'Lock',
    scene: 'Scene',
    script: 'Scene',
    automation: 'Automation',
    input_boolean: 'Switch',
    button: 'Button',
    input_button: 'Button',
};

export function isWidgetControl(entityId) {
    const domain = String(entityId || '').split('.')[0];
    return Object.prototype.hasOwnProperty.call(WIDGET_CONTROL_LABELS, domain);
}

/** Keep a real name. Turn "light.gf_demo_track_light" into words. */
export function widgetDisplayName(name, entityId) {
    const raw = String(name || '').trim();
    const id = String(entityId || '').trim();
    const looksLikeId = !raw || raw === id || (raw.includes('.') && !raw.includes(' '));
    if (!looksLikeId) return raw;
    const tail = (raw.includes('.') ? raw.split('.').pop() : id.split('.').pop()) || raw || id;
    return tail
        .replace(/_/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function widgetControlLabel(entityId) {
    const domain = String(entityId || '').split('.')[0];
    return WIDGET_CONTROL_LABELS[domain] || 'Control';
}

let lastSyncKey = '';
let syncGeneration = 0;
let appStateSub = null;

function canSync() {
    if (Platform.OS !== 'ios') return false;
    try {
        return !!SceneWidget.isAvailable();
    } catch (e) {
        console.log('[SceneWidget] unavailable:', e?.message || e);
        return false;
    }
}

function normalizeScenes(scenes) {
    if (!Array.isArray(scenes)) return [];
    const out = [];
    const seen = new Set();
    for (const scene of scenes) {
        const entityId = scene?.entity_id || scene?.id;
        if (!entityId || typeof entityId !== 'string' || seen.has(entityId)) continue;
        seen.add(entityId);
        const name = scene?.name || scene?.label || scene?.friendly_name || entityId;
        out.push({ entity_id: entityId, name: String(name) });
    }
    return out;
}

/** null means every Quick Scene. An array is the chosen subset, in display order. */
export async function getWidgetSceneIds() {
    try {
        const raw = await AsyncStorage.getItem(SELECTION_KEY);
        if (raw == null) return null;
        const ids = JSON.parse(raw);
        return Array.isArray(ids) ? ids.map((id) => String(id)) : null;
    } catch {
        return null;
    }
}

export async function setWidgetSceneIds(ids) {
    await AsyncStorage.setItem(SELECTION_KEY, JSON.stringify(ids));
    lastSyncKey = '';
    refreshFromServer();
}

export async function getWidgetIcons() {
    try {
        const raw = await AsyncStorage.getItem(ICONS_KEY);
        const parsed = raw ? JSON.parse(raw) : {};
        return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
        return {};
    }
}

/** True draws the name under the icon. False draws the icon alone. */
export async function getWidgetShowNames() {
    try {
        const raw = await AsyncStorage.getItem(SHOW_NAMES_KEY);
        if (raw == null) return true;
        return raw === '1' || raw === 'true';
    } catch {
        return true;
    }
}

export async function setWidgetShowNames(show) {
    const on = !!show;
    await AsyncStorage.setItem(SHOW_NAMES_KEY, on ? '1' : '0');
    try {
        SceneWidget.setShowNames(on);
    } catch (e) {
        console.log('[SceneWidget] show names failed:', e?.message || e);
    }
}

export async function setWidgetIcon(entityId, icon) {
    const icons = await getWidgetIcons();
    const next = { ...icons };
    const value = String(icon || '');
    if (!entityId) return next;
    if (!value) delete next[entityId];
    else next[entityId] = value;
    await AsyncStorage.setItem(ICONS_KEY, JSON.stringify(next));
    lastSyncKey = '';
    refreshFromServer();
    return next;
}

async function attachIcons(scenes) {
    const icons = await getWidgetIcons();
    return scenes.map((scene) => ({
        ...scene,
        icon: String(icons[scene.entity_id] || ''),
    }));
}

async function applyWidgetSelection(scenes) {
    const list = normalizeScenes(scenes);
    const byId = new Map(list.map((scene) => [scene.entity_id, scene]));
    const selected = await getWidgetSceneIds();
    if (selected == null) {
        const scenes = list.filter((item) => {
            const id = item.entity_id;
            return id.startsWith('scene.') || id.startsWith('script.');
        });
        return (scenes.length ? scenes : list).slice(0, MAX_QUICK_SCENES);
    }
    const picked = [];
    for (const id of selected) {
        const scene = byId.get(id) || { entity_id: id, name: widgetDisplayName('', id) };
        if (!scene.entity_id) continue;
        picked.push(scene);
        if (picked.length >= MAX_QUICK_SCENES) break;
    }
    return picked;
}

async function writeScenes(scenes, gen) {
    const haUrl = (await getHaUrl()) || '';
    const haToken = (await getHaToken().catch(() => '')) || '';
    if (gen !== syncGeneration) return;
    if (!haUrl || !haToken) {
        console.log('[SceneWidget] skipped sync, HA URL or token missing');
        return;
    }
    const payload = await attachIcons(await applyWidgetSelection(scenes));
    const key = `${haUrl}\n${haToken}\n${JSON.stringify(payload)}`;
    if (key === lastSyncKey) return;
    lastSyncKey = key;
    SceneWidget.syncScenes(payload, haUrl, haToken);
    try {
        SceneWidget.setShowNames(await getWidgetShowNames());
    } catch (e) {
        console.log('[SceneWidget] show names failed:', e?.message || e);
    }
    console.log(`[SceneWidget] synced ${payload.length} scenes`);
}

/**
 * Push this home's controls (max 4, caller order) plus the HA URL and
 * long-lived token into the widget store. Pass [] when this home has none.
 */
export async function syncSceneWidgetScenes(scenes) {
    if (!canSync()) return;
    const gen = ++syncGeneration;
    try {
        await writeScenes(scenes, gen);
    } catch (e) {
        console.log('[SceneWidget] sync failed:', e?.message || e);
    }
}

/** null = could not load (leave the store alone). [] = this home has no Quick Scenes. */
async function fetchSelectedQuickScenes() {
    const adminUrl = await getAdminUrl();
    const haUrl = await getHaUrl();
    const haToken = await getHaToken().catch(() => '');
    if (!adminUrl || !haToken) return null;

    const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
    const res = await fetch(`${base}api/quick-scenes?t=${Date.now()}`, {
        headers: {
            Authorization: `Bearer ${haToken}`,
            'Content-Type': 'application/json',
        },
    });
    if (!res.ok) return null;
    const data = await res.json().catch(() => null);
    if (!Array.isArray(data)) return null;

    const saved = await getWidgetSceneIds();
    const ids = Array.isArray(saved)
        ? saved.slice(0, MAX_QUICK_SCENES)
        : data.map((scene) => scene?.entity_id).filter(Boolean).slice(0, MAX_QUICK_SCENES);
    if (!ids.length || !haUrl) {
        return ids.map((id) => ({ entity_id: id, name: widgetDisplayName('', id) }));
    }

    const haBase = haUrl.replace(/\/+$/, '');
    return Promise.all(ids.map(async (id) => {
        try {
            const stateRes = await fetch(`${haBase}/api/states/${encodeURIComponent(id)}`, {
                headers: { Authorization: `Bearer ${haToken}` },
            });
            if (!stateRes.ok) return { entity_id: id, name: widgetDisplayName('', id) };
            const state = await stateRes.json().catch(() => null);
            return {
                entity_id: id,
                name: widgetDisplayName(state?.attributes?.friendly_name, id),
            };
        } catch {
            return { entity_id: id, name: widgetDisplayName('', id) };
        }
    }));
}

async function refreshFromServer() {
    if (!canSync()) return;
    const gen = ++syncGeneration;
    try {
        const scenes = await fetchSelectedQuickScenes();
        if (gen !== syncGeneration || scenes == null) return;
        await writeScenes(scenes, gen);
    } catch (e) {
        console.log('[SceneWidget] refresh failed:', e?.message || e);
    }
}

/**
 * Call once the HA connection is ready (app start, after login, house change).
 * Also refreshes when the app returns to the foreground.
 */
export function startSceneWidgetSync() {
    if (!canSync()) return;
    refreshFromServer();
    if (appStateSub) return;
    appStateSub = AppState.addEventListener('change', (state) => {
        if (state === 'active') refreshFromServer();
    });
}

/** Force a server refresh of this home's Quick Scenes. */
export function resyncSceneWidgetNow() {
    if (!canSync()) return;
    lastSyncKey = '';
    refreshFromServer();
}
