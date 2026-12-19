/**
 * HA entity updates: apply only fields that actually changed.
 * - WebSocket state_changed: diff old_state → new_state
 * - Local climate actions: patch only the field that service touched
 */
import { Platform } from 'react-native';

const LIGHT_HOLD_MS = 4000;
const lightHolds = new Map();

function attrsEqual(a, b) {
    if (a === b) return true;
    if (a == null || b == null) return false;
    if (Array.isArray(a) && Array.isArray(b)) {
        return a.length === b.length && a.every((v, i) => v === b[i]);
    }
    return false;
}

/**
 * Merge a state_changed event by applying only attribute/state diffs from this event.
 */
export function applyHaStateChangedEvent(prevEntity, eventData) {
    const { old_state: oldState, new_state: newState } = eventData || {};
    if (!newState) return prevEntity;
    if (!prevEntity || prevEntity.entity_id !== newState.entity_id) {
        return newState;
    }
    if (!oldState) {
        return newState;
    }

    const oldAttrs = oldState.attributes || {};
    const newAttrs = newState.attributes || {};
    const changedAttrs = {};
    const allKeys = new Set([...Object.keys(oldAttrs), ...Object.keys(newAttrs)]);

    for (const key of allKeys) {
        const nextVal = newAttrs[key];
        const prevVal = oldAttrs[key];
        if (!attrsEqual(nextVal, prevVal) && nextVal !== undefined) {
            changedAttrs[key] = nextVal;
        }
    }

    const nextEntityState = newState.state !== oldState.state
        ? newState.state
        : prevEntity.state;

    return {
        ...prevEntity,
        state: nextEntityState,
        attributes: {
            ...(prevEntity.attributes || {}),
            ...changedAttrs,
        },
        last_changed: newState.last_changed ?? prevEntity.last_changed,
        last_updated: newState.last_updated ?? prevEntity.last_updated,
    };
}

export function getClimateTempBounds(attributes = {}) {
    const min = attributes.min_temp;
    const max = attributes.max_temp;
    return {
        min: min != null && !Number.isNaN(Number(min)) ? Number(min) : null,
        max: max != null && !Number.isNaN(Number(max)) ? Number(max) : null,
    };
}

export function isClimateTemperatureValid(temp, attributes = {}) {
    if (temp == null || Number.isNaN(Number(temp))) return false;
    const t = Number(temp);
    const { min, max } = getClimateTempBounds(attributes);
    if (min != null && t < min) return false;
    if (max != null && t > max) return false;
    return true;
}

/**
 * Latest Home Assistant snapshot, keeping any local fields the snapshot does not mention.
 * Used when several events for one light were grouped: a color set in an earlier
 * event must survive a later brightness tick.
 */
export function mergeLatestHaState(prevEntity, newState) {
    if (!newState) return prevEntity;
    if (!prevEntity || prevEntity.entity_id !== newState.entity_id) return newState;
    return {
        ...prevEntity,
        state: newState.state ?? prevEntity.state,
        attributes: {
            ...(prevEntity.attributes || {}),
            ...(newState.attributes || {}),
        },
        last_changed: newState.last_changed ?? prevEntity.last_changed,
        last_updated: newState.last_updated ?? prevEntity.last_updated,
    };
}

function hsToRgb(hue, saturation) {
    const h = ((Number(hue) % 360) + 360) % 360;
    const s = Math.max(0, Math.min(100, Number(saturation))) / 100;
    const c = s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = 1 - c;
    let r = 0;
    let g = 0;
    let b = 0;
    if (h < 60) [r, g, b] = [c, x, 0];
    else if (h < 120) [r, g, b] = [x, c, 0];
    else if (h < 180) [r, g, b] = [0, c, x];
    else if (h < 240) [r, g, b] = [0, x, c];
    else if (h < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return [Math.round((r + m) * 255), Math.round((g + m) * 255), Math.round((b + m) * 255)];
}

function patchLightCommand(attrs, service, data = {}) {
    let state;
    if (service === 'turn_off') state = 'off';
    else if (service === 'turn_on') state = 'on';
    else if (service === 'toggle') state = 'on';
    else return null;

    if (service !== 'turn_off') {
        if (data.brightness != null) attrs.brightness = data.brightness;
        const hasColor = Array.isArray(data.rgb_color) || Array.isArray(data.hs_color) || Array.isArray(data.xy_color);
        const hasTemp = data.color_temp_kelvin != null || data.color_temp != null;
        if (hasColor) {
            delete attrs.color_temp;
            delete attrs.color_temp_kelvin;
        }
        if (hasTemp) {
            delete attrs.rgb_color;
            delete attrs.hs_color;
            delete attrs.xy_color;
        }
        if (Array.isArray(data.rgb_color)) {
            attrs.rgb_color = data.rgb_color;
            attrs.color_mode = 'rgb';
        }
        if (Array.isArray(data.hs_color)) {
            attrs.hs_color = data.hs_color;
            attrs.rgb_color = hsToRgb(data.hs_color[0], data.hs_color[1] ?? 100);
            attrs.color_mode = 'hs';
        }
        if (Array.isArray(data.xy_color)) attrs.xy_color = data.xy_color;
        if (data.color_temp_kelvin != null) {
            const kelvin = Number(data.color_temp_kelvin);
            attrs.color_temp_kelvin = kelvin;
            if (kelvin > 0) attrs.color_temp = Math.round(1000000 / kelvin);
            attrs.color_mode = 'color_temp';
        } else if (data.color_temp != null) {
            const mired = Number(data.color_temp);
            attrs.color_temp = mired;
            if (mired > 0) attrs.color_temp_kelvin = Math.round(1000000 / mired);
            attrs.color_mode = 'color_temp';
        }
    }
    return state;
}

/** Show a light command on screen before Home Assistant echoes it back. */
export function applyLightServiceToEntity(entity, service, data = {}) {
    if (!entity) return entity;
    const attrs = { ...(entity.attributes || {}) };
    const state = patchLightCommand(attrs, service, data);
    if (state == null) return entity;
    if (service === 'toggle') {
        return {
            ...entity,
            state: entity.state === 'on' ? 'off' : 'on',
            attributes: attrs,
        };
    }
    return { ...entity, state, attributes: attrs };
}

/**
 * Android groups Home Assistant events, and a late snapshot can wipe a color
 * or brightness the user just set. Remember the command and keep those fields
 * until the light reports them, or the hold expires.
 */
export function rememberLightCommand(entityId, service, data = {}) {
    if (Platform.OS !== 'android' || service === 'toggle') return;
    if (!entityId || !String(entityId).startsWith('light.')) return;
    if (service === 'turn_off') {
        lightHolds.set(entityId, { until: Date.now() + LIGHT_HOLD_MS, state: 'off', attrs: {} });
        return;
    }
    const prev = lightHolds.get(entityId);
    const attrs = { ...(prev?.attrs || {}) };
    const state = patchLightCommand(attrs, service, data);
    if (state == null) return;
    lightHolds.set(entityId, {
        until: Date.now() + LIGHT_HOLD_MS,
        state: state || prev?.state,
        attrs,
    });
}

function kelvinOf(attrs = {}) {
    const kelvin = Number(attrs.color_temp_kelvin);
    const mired = Number(attrs.color_temp);
    const fromKelvin = Number.isFinite(kelvin) && kelvin > 0 ? kelvin : null;
    const fromMired = Number.isFinite(mired) && mired > 0 ? Math.round(1000000 / mired) : null;
    if (fromKelvin != null && fromMired != null && Math.abs(fromKelvin - fromMired) > 80) return fromMired;
    return fromKelvin ?? fromMired;
}

function lightHoldReached(entity, hold) {
    if (hold.state && entity?.state !== hold.state) return false;
    const attrs = entity?.attributes || {};
    const want = hold.attrs || {};
    if (want.brightness != null) {
        const got = Number(attrs.brightness);
        if (!Number.isFinite(got) || Math.abs(got - Number(want.brightness)) > 8) return false;
    }
    if (Array.isArray(want.rgb_color)) {
        const got = attrs.rgb_color;
        if (!Array.isArray(got) || want.rgb_color.some((c, i) => Math.abs(Number(c) - Number(got[i])) > 12)) return false;
    }
    if (want.color_temp_kelvin != null) {
        const got = kelvinOf(attrs);
        if (got == null || Math.abs(got - Number(want.color_temp_kelvin)) > 80) return false;
    }
    return true;
}

export function entityAfterLightHold(entity) {
    if (Platform.OS !== 'android' || !entity?.entity_id) return entity;
    const hold = lightHolds.get(entity.entity_id);
    if (!hold) return entity;
    if (Date.now() > hold.until || lightHoldReached(entity, hold)) {
        lightHolds.delete(entity.entity_id);
        return entity;
    }
    return {
        ...entity,
        state: hold.state || entity.state,
        attributes: { ...(entity.attributes || {}), ...hold.attrs },
    };
}

/** Queue every state_changed for one entity so an earlier color is not dropped. */
export function pushHaEvent(batch, eventData) {
    const state = eventData?.new_state;
    if (!batch || !state?.entity_id) return;
    const list = batch.get(state.entity_id);
    if (list) {
        list.push(eventData);
        if (list.length > 24) list.splice(0, list.length - 24);
    } else {
        batch.set(state.entity_id, [eventData]);
    }
}

/** Replay a burst in order, then keep a recent light command if Home Assistant is behind. */
export function foldHaStateEvents(prevEntity, events) {
    let entity = prevEntity;
    for (const event of events || []) {
        if (!event?.new_state) continue;
        entity = entity ? applyHaStateChangedEvent(entity, event) : event.new_state;
    }
    return entityAfterLightHold(entity);
}

/** Apply only the fields our climate service call is meant to change. */
export function applyClimateServiceToEntity(entity, service, data) {
    if (!entity) return entity;

    const patch = { attributes: {} };

    switch (service) {
        case 'set_temperature':
            if (data.temperature != null) {
                if (!isClimateTemperatureValid(data.temperature, entity.attributes)) {
                    return entity;
                }
                patch.attributes.temperature = data.temperature;
            }
            break;
        case 'set_fan_mode':
            if (data.fan_mode != null) {
                patch.attributes.fan_mode = data.fan_mode;
            }
            break;
        case 'set_hvac_mode':
            if (data.hvac_mode != null) {
                patch.state = data.hvac_mode;
                patch.attributes.hvac_mode = data.hvac_mode;
            }
            break;
        case 'set_preset_mode':
            if (data.preset_mode != null) {
                patch.attributes.preset_mode = data.preset_mode;
            }
            break;
        default:
            return entity;
    }

    return {
        ...entity,
        ...(patch.state != null ? { state: patch.state } : {}),
        attributes: {
            ...(entity.attributes || {}),
            ...patch.attributes,
        },
    };
}

/** @deprecated Use applyHaStateChangedEvent for websocket updates */
export function mergeHaEntityUpdate(prev, newState) {
    if (!newState) return prev;
    if (!prev || prev.entity_id !== newState.entity_id) return newState;
    return applyHaStateChangedEvent(prev, {
        old_state: prev,
        new_state: newState,
    });
}
