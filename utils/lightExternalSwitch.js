/**
 * Some lamps keep reporting "on" (and a brightness) while a separate entity
 * cuts their power. That companion uses the same object id plus `_switch`:
 *   light.smart_lamp_test
 *   light.smart_lamp_test_switch
 * The switch is the real on/off. The lamp card follows it and commands it.
 *
 * Lookups go through one id index. Do not scan the full entity list per light.
 */

function entityIdOf(entry) {
    return typeof entry === 'string' ? entry : entry?.entity_id;
}

function entityStateOf(entry) {
    if (!entry || typeof entry === 'string') return null;
    return entry.state ?? entry.stateObj?.state ?? null;
}

function asIndex(indexOrEntities) {
    if (indexOrEntities?.ids instanceof Set) return indexOrEntities;
    return createLightSwitchIndex(indexOrEntities);
}

export function isLampEntityId(entityId) {
    return typeof entityId === 'string'
        && entityId.startsWith('light.')
        && !/_switch$/i.test(entityId);
}

/** One pass over the entity list. Reuse this for every light in a room. */
export function createLightSwitchIndex(entities) {
    const ids = new Set();
    const byId = new Map();
    for (const entry of entities || []) {
        const id = entityIdOf(entry);
        if (!id || ids.has(id)) continue;
        ids.add(id);
        if (entry && typeof entry === 'object') byId.set(id, entry);
    }
    return { ids, byId };
}

/** `light.foo` → `light.foo_switch` or `switch.foo_switch`, when that entity exists. */
export function externalSwitchIdForLight(entityId, indexOrEntities) {
    if (!isLampEntityId(entityId)) return null;
    const { ids } = asIndex(indexOrEntities);
    const objectId = entityId.slice(entityId.indexOf('.') + 1);
    const lightSwitchId = `light.${objectId}_switch`;
    if (ids.has(lightSwitchId)) return lightSwitchId;
    const switchId = `switch.${objectId}_switch`;
    if (ids.has(switchId)) return switchId;
    return null;
}

/** True when this entity is the external switch of another light. */
export function isLightExternalSwitchEntity(entityId, indexOrEntities) {
    if (typeof entityId !== 'string' || !/_switch$/i.test(entityId)) return false;
    const objectId = entityId.replace(/^[^.]+\./, '').replace(/_switch$/i, '');
    const lampId = `light.${objectId}`;
    if (lampId === entityId) return false;
    return asIndex(indexOrEntities).ids.has(lampId);
}

/** The companion switch is off, so this lamp has no power. */
export function isLightSwitchOff(light, indexOrEntities) {
    if (!light?.entity_id || !isLampEntityId(light.entity_id)) return false;
    const index = asIndex(indexOrEntities);
    const switchId = light.externalSwitchEntityId || externalSwitchIdForLight(light.entity_id, index);
    if (!switchId) return false;
    return entityStateOf(index.byId.get(switchId)) === 'off';
}

/**
 * Copy the light so the card shows off while its external switch is off.
 * Does not mutate the live Home Assistant state object.
 */
export function presentLightWithSwitch(light, indexOrEntities) {
    if (!light?.entity_id) return light;
    const index = asIndex(indexOrEntities);
    const switchId = light.externalSwitchEntityId || externalSwitchIdForLight(light.entity_id, index);
    if (!switchId) return light;

    const next = { ...light, externalSwitchEntityId: switchId };
    const switchState = entityStateOf(index.byId.get(switchId));
    const lightState = light.stateObj?.state ?? light.state;
    if (switchState !== 'off' || lightState !== 'on') return next;

    const stateObj = light.stateObj
        ? { ...light.stateObj, state: 'off' }
        : { state: 'off', attributes: { ...(light.attributes || {}) } };
    return { ...next, state: 'off', stateObj };
}

/**
 * Turn the lamp and its external switch together.
 * Brightness and color stay on the lamp. The switch only gets on/off.
 *
 * `call(domain, service, data)` — same shape as the dashboard service caller.
 */
export function commandLightWithSwitch(entityId, service, data, entities, call) {
    if (!call || !entityId) return;
    const lightDomain = entityId.split('.')[0];
    const payload = { ...(data || {}), entity_id: entityId };
    const switchId = externalSwitchIdForLight(entityId, entities);
    if (!switchId) {
        call(lightDomain, service, payload);
        return;
    }

    const switchDomain = switchId.split('.')[0];
    const turningOff = service === 'turn_off';
    const switchEntry = asIndex(entities).byId.get(switchId);
    const switchOff = entityStateOf(switchEntry) === 'off';
    // Color and brightness cannot run through a switch that is off.
    // Leave the switch off. A plain on/off tap still commands it.
    const adjustment = service === 'turn_on' && data && Object.keys(data).some((key) => (
        key !== 'entity_id' && data[key] != null
    ));
    if (switchOff && adjustment) return;

    call(switchDomain, turningOff ? 'turn_off' : 'turn_on', { entity_id: switchId });
    call(lightDomain, service === 'toggle' ? 'turn_on' : service, payload);
}
