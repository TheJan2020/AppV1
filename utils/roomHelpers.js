/**
 * Music Assistant players: prefer matching entity registry `config_entry_id` to a Music Assistant
 * integration entry (most reliable). Fallback: legacy `platform`, state `mass_player_type`.
 *
 * @param {object} re — entity registry row (may include `config_entry_id`)
 * @param {object|null} stateObj — live state for `mass_player_type`
 * @param {string[]|Set|null} musicAssistantConfigEntryIds — `entry_id`s where domain is `music_assistant`
 */
import { inferCoverLayer, findCoverMapping, isMasterCover } from './coverWindows';
import { findLinkedRemote } from './tvRemote';
import { attachAcPowerSwitches } from './acPowerSwitch';
import { createLightSwitchIndex, isLightExternalSwitchEntity, presentLightWithSwitch } from './lightExternalSwitch';
import { sortByNaturalName } from './naturalSort';
import { haEntityDisplayName } from './haEntityName';

export function isMusicAssistantMediaPlayer(re, stateObj, musicAssistantConfigEntryIds = null) {
    const ids =
        musicAssistantConfigEntryIds instanceof Set
            ? musicAssistantConfigEntryIds
            : Array.isArray(musicAssistantConfigEntryIds) && musicAssistantConfigEntryIds.length > 0
              ? new Set(musicAssistantConfigEntryIds)
              : null;
    if (ids?.size && re?.config_entry_id && ids.has(re.config_entry_id)) return true;
    if (re?.platform === 'music_assistant') return true;
    const v = stateObj?.attributes?.mass_player_type;
    return v != null && v !== '';
}

/** Infer temperature / humidity when admin sensorType is unset ("Auto"). */
export function inferSensorType(entityId, stateObj, mappedType = null) {
    if (mappedType) return mappedType;
    if (isDeviceChipTemperature(entityId, stateObj)) return null;

    const dc = (stateObj?.attributes?.device_class || '').toLowerCase();
    if (dc === 'temperature') return 'temperature';
    if (dc === 'humidity') return 'humidity';
    if (dc === 'door' || dc === 'window' || dc === 'opening' || dc === 'garage_door') return 'door';
    if (dc === 'motion') return 'motion';
    if (dc === 'occupancy') return 'occupancy';
    if (dc === 'battery') return 'battery';
    if (dc === 'power' || dc === 'energy') return 'power';
    if (dc === 'smoke' || dc === 'gas' || dc === 'carbon_monoxide') return 'smoke';
    if (dc === 'moisture') return 'water';

    const id = (entityId || '').toLowerCase();
    if (id.includes('humidity')) return 'humidity';
    if (
        id.includes('temperature') ||
        id.includes('_temp') ||
        id.endsWith('.temp') ||
        id.includes('indoor_temp') ||
        id.includes('room_temp')
    ) {
        return 'temperature';
    }
    return null;
}

/** Light/switch board temps are not room climate. */
export function isDeviceChipTemperature(entityId, stateObj) {
    const id = String(entityId || '').toLowerCase();
    if (id.includes('device_temperature') || id.includes('_device_temp')) return true;
    const name = String(stateObj?.attributes?.friendly_name || '').toLowerCase();
    if (name.includes('device temperature')) return true;
    if (name.includes('switch') && name.includes('temperature') && !name.includes('air quality')) return true;
    return false;
}

function isAirQualityClimateSensor(entityId) {
    return String(entityId || '').toLowerCase().includes('air_quality');
}

/** SmartThings AC companion sensors — often hidden in HA, so they flash then vanish. */
function isAcCompanionClimateSensor(entityId) {
    const id = String(entityId || '').toLowerCase();
    return id.includes('_ac_humidity') || id.includes('_ac_temperature');
}

/** Backend structure rows only have entity_id + area_id — no hidden_by yet. */
function isStructureOnlyRegistryRow(re) {
    return !re?.device_id
        && re?.hidden_by == null
        && re?.disabled_by == null
        && re?.entity_category == null
        && !re?.platform;
}

/** Temp/humidity sensors are often HA "diagnostic" — still show them in rooms. */
function isRoomClimateSensor(re, stateObj, mappedType) {
    if (!re?.entity_id?.startsWith('sensor.')) return false;
    const type = inferSensorType(re.entity_id, stateObj, mappedType);
    return type === 'temperature' || type === 'humidity';
}

/** Entity ids assigned to any of the given area_ids (direct or via device area). */
export function getEntityIdsForAreaIds(areaIds, registryDevices = [], registryEntities = []) {
    const areaSet = areaIds instanceof Set ? areaIds : new Set(areaIds || []);
    if (!areaSet.size) return new Set();

    const deviceAreaById = buildDeviceAreaMap(registryDevices);
    const entityIds = new Set();
    for (const re of registryEntities) {
        if (!re?.entity_id) continue;
        const area = resolveEntityAreaId(re, deviceAreaById);
        if (area && areaSet.has(area)) entityIds.add(re.entity_id);
    }
    return entityIds;
}

export function buildDeviceAreaMap(registryDevices = []) {
    const map = new Map();
    for (const d of Array.isArray(registryDevices) ? registryDevices : []) {
        if (d?.id && d.area_id) map.set(d.id, d.area_id);
    }
    return map;
}

/** Same as Home Assistant `area_id(entity)`: entity area wins over the device area. */
export function resolveEntityAreaId(re, deviceAreaById) {
    if (re?.area_id) return re.area_id;
    if (re?.device_id && deviceAreaById?.get) return deviceAreaById.get(re.device_id) || null;
    return null;
}

/** Admin showInApp: 1 show, 0 hide. Empty hides sensors and shows other devices. */
export function isShownToLayUser(entityId, row) {
    const flag = row?.showInApp;
    if (flag === 1 || flag === true || flag === '1') return true;
    if (flag === 0 || flag === false || flag === '0') return false;
    const id = String(entityId || '');
    if (id.startsWith('sensor.') || id.startsWith('binary_sensor.')) return false;
    return true;
}

export function explicitVisibilityRows(entities) {
    if (!Array.isArray(entities)) return [];
    const out = [];
    for (const row of entities) {
        if (!row?.entity_id) continue;
        if (row.showInApp === 1 || row.showInApp === true || row.showInApp === '1') {
            out.push({ entity_id: row.entity_id, showInApp: 1 });
        } else if (row.showInApp === 0 || row.showInApp === false || row.showInApp === '0') {
            out.push({ entity_id: row.entity_id, showInApp: 0 });
        }
    }
    return out;
}

function visibilityMap(sensorMappings, visibilityRows) {
    const map = new Map();
    const add = (list) => {
        for (const row of Array.isArray(list) ? list : []) {
            if (!row?.entity_id) continue;
            const prev = map.get(row.entity_id);
            map.set(row.entity_id, prev ? { ...prev, ...row } : row);
        }
    };
    add(sensorMappings);
    add(visibilityRows);
    return map;
}

export const getRoomEntities = (
    room,
    registryDevices = [],
    registryEntities = [],
    allEntities = [],
    sensorMappings = [],
    coverMappings = [],
    mediaMappings = [],
    musicAssistantConfigEntryIds = null,
    climateMappings = [],
    visibilityRows = [],
) => {
    if (!room) {
        return {
            lights: [],
            fans: [],
            climates: [],
            covers: [],
            cameras: [],
            sensors: [],
            doors: [],
            switches: [],
            automations: [],
            scripts: [],
            booleans: [],
            medias: [],
            musicMedias: [],
        };
    }

    const safeRegistryDevices = Array.isArray(registryDevices) ? registryDevices : [];
    const safeRegistryEntities = Array.isArray(registryEntities) ? registryEntities : [];
    const safeAllEntities = Array.isArray(allEntities) ? allEntities : [];
    const safeSensorMappings = Array.isArray(sensorMappings) ? sensorMappings : [];
    const safeCoverMappings = Array.isArray(coverMappings) ? coverMappings : [];
    const safeMediaMappings = Array.isArray(mediaMappings) ? mediaMappings : [];
    const safeClimateMappings = Array.isArray(climateMappings) ? climateMappings : [];
    const shownById = visibilityMap(safeSensorMappings, visibilityRows);
    const stateById = new Map();
    for (const entity of safeAllEntities) {
        if (entity?.entity_id && !stateById.has(entity.entity_id)) stateById.set(entity.entity_id, entity);
    }
    const sensorMappingById = new Map();
    for (const mapping of safeSensorMappings) {
        if (mapping?.entity_id) sensorMappingById.set(mapping.entity_id, mapping);
    }
    const mediaMappingById = new Map();
    for (const mapping of safeMediaMappings) {
        if (mapping?.entity_id) mediaMappingById.set(mapping.entity_id, mapping);
    }
    const climateMappingById = new Map();
    for (const mapping of safeClimateMappings) {
        if (mapping?.entity_id) climateMappingById.set(mapping.entity_id, mapping);
    }

    const deviceAreaById = buildDeviceAreaMap(safeRegistryDevices);
    const deviceById = new Map(safeRegistryDevices.map((device) => [device.id, device]));

    /**
     * Room membership follows Home Assistant **Areas** (Settings → Areas & Zones → Areas),
     * not geographic **Zones** (used for presence / automations).
     * An entity is in this room when `area_id(entity)` matches — entity area first,
     * otherwise the device’s area. An entity assigned to another room is not pulled
     * in just because its device still lives here.
     */
    const potentialEntities = safeRegistryEntities.filter(re => {
        if (resolveEntityAreaId(re, deviceAreaById) !== room.area_id) return false;
        if (re.disabled_by) return false;
        const visibility = shownById.get(re.entity_id);
        const flag = visibility?.showInApp;
        const forcedShow = flag === 1 || flag === true || flag === '1';
        // Explicit Show is the admin override for sensors HA marks hidden or diagnostic.
        if (!forcedShow) {
            if (re.hidden_by) return false;
            if (re.entity_category === 'config') return false;
            if (re.entity_category === 'diagnostic') {
                const stateObj = stateById.get(re.entity_id);
                const mapping = sensorMappingById.get(re.entity_id);
                if (!isRoomClimateSensor(re, stateObj, mapping?.sensorType || null)) return false;
            }
        }
        if (!isShownToLayUser(re.entity_id, visibility)) return false;
        return true;
    });


    const lightSwitchIndex = createLightSwitchIndex(stateById.values());
    for (const re of safeRegistryEntities) {
        const id = re?.entity_id;
        if (!id || lightSwitchIndex.ids.has(id)) continue;
        if (id.startsWith('light.') || id.startsWith('switch.')) lightSwitchIndex.ids.add(id);
    }

    const lightEntries = potentialEntities.filter(re => (
        re.entity_id.startsWith('light.')
        && !isLightExternalSwitchEntity(re.entity_id, lightSwitchIndex)
    ));
    const lockEntries = potentialEntities.filter(re => re.entity_id.startsWith('lock.'));
    const fanEntries = potentialEntities.filter(re => re.entity_id.startsWith('fan.'));
    const climateEntries = potentialEntities.filter(re => re.entity_id.startsWith('climate.'));
    const coverEntries = potentialEntities.filter(re => re.entity_id.startsWith('cover.'));
    /**
     * Room “Media” = TV-style players only. Many integrations omit `device_class: tv`,
     * so we **exclude** obvious music/speaker entities instead of requiring a TV signal.
     */
    const excludedMediaTypes = new Set(['speaker', 'music']);
    const isTvMediaPlayer = re => {
        const map = mediaMappingById.get(re.entity_id);
        const t = (map?.mediaType?.type || '').toLowerCase();
        if (excludedMediaTypes.has(t)) return false;

        const stateObj = stateById.get(re.entity_id);
        if (isMusicAssistantMediaPlayer(re, stateObj, musicAssistantConfigEntryIds)) return false;

        const dc = stateObj?.attributes?.device_class;
        if (dc === 'speaker' || dc === 'receiver') return false;

        return true;
    };
    const mediaEntries = potentialEntities.filter(
        re => re.entity_id.startsWith('media_player.') && isTvMediaPlayer(re)
    );

    /** Room music / speakers: admin mapping, HA `device_class: speaker`, or Music Assistant players */
    const isMusicMediaPlayer = re => {
        if (!re.entity_id.startsWith('media_player.')) return false;
        const stateObj = stateById.get(re.entity_id);
        if (isMusicAssistantMediaPlayer(re, stateObj, musicAssistantConfigEntryIds)) return true;
        const map = mediaMappingById.get(re.entity_id);
        const t = (map?.mediaType?.type || '').toLowerCase();
        if (t === 'speaker' || t === 'music') return true;
        const dc = stateObj?.attributes?.device_class;
        return dc === 'speaker' || dc === 'receiver';
    };
    const musicEntries = potentialEntities.filter(isMusicMediaPlayer);

    // Dev only (Expo Go): explain why music players do or do not show in a room.
    if (typeof __DEV__ !== 'undefined' && __DEV__ && (mediaEntries.length || musicEntries.length || safeRegistryEntities.some((re) => re.entity_id?.startsWith('media_player.')))) {
        const unassignedMass = safeRegistryEntities
            .filter((re) => (
                re.entity_id?.startsWith('media_player.')
                && isMusicAssistantMediaPlayer(re, stateById.get(re.entity_id), musicAssistantConfigEntryIds)
                && !resolveEntityAreaId(re, deviceAreaById)
            ))
            .map((re) => re.entity_id);
        const sig = JSON.stringify([
            room.area_id,
            mediaEntries.map((r) => r.entity_id),
            musicEntries.map((r) => r.entity_id),
            unassignedMass,
            Array.isArray(musicAssistantConfigEntryIds) ? musicAssistantConfigEntryIds.length : 0,
        ]);
        if (!globalThis.__musicDebugSeen) globalThis.__musicDebugSeen = new Set();
        if (!globalThis.__musicDebugSeen.has(sig)) {
            globalThis.__musicDebugSeen.add(sig);
            console.log('[Music] room', room.area_id, {
                tvPlayers: mediaEntries.map((r) => r.entity_id),
                musicPlayers: musicEntries.map((r) => r.entity_id),
                musicAssistantEntries: Array.isArray(musicAssistantConfigEntryIds) ? musicAssistantConfigEntryIds.length : 0,
                massPlayersWithNoArea: unassignedMass,
            });
        }
    }
    const switchEntries = potentialEntities.filter(re => re.entity_id.startsWith('switch.'));
    const automationEntries = potentialEntities.filter(re => re.entity_id.startsWith('automation.'));
    const scriptEntries = potentialEntities.filter(re => re.entity_id.startsWith('script.'));
    const booleanEntries = potentialEntities.filter(re => re.entity_id.startsWith('input_boolean.'));
    const remoteEntries = potentialEntities.filter(re => re.entity_id.startsWith('remote.'));
    // Remotes may live on the same device but not be assigned to the room area —
    // still link them so Samsung/Apple KEY / send_command targeting works.
    const allRemoteEntries = safeRegistryEntities.filter(re => re.entity_id.startsWith('remote.'));
    const binaryEntries = potentialEntities.filter(re => re.entity_id.startsWith('binary_sensor.'));
    const sensorEntries = potentialEntities.filter(re => re.entity_id.startsWith('sensor.'));

    const mapEntity = (reg) => {
        const stateObj = stateById.get(reg.entity_id);
        const mapping = sensorMappingById.get(reg.entity_id);
        const coverMapping = findCoverMapping(reg.entity_id, safeCoverMappings);
        return {
            ...reg,
            stateObj: stateObj || { state: 'unavailable', attributes: {} },
            displayName: haEntityDisplayName({
                entityId: reg.entity_id,
                state: stateObj,
                registryEntity: reg,
                device: reg.device_id ? deviceById.get(reg.device_id) : null,
            }),
            sensorType: inferSensorType(reg.entity_id, stateObj, mapping?.sensorType || null),
            coverType: coverMapping?.coverType || null,
            coverDirection: coverMapping?.coverDirection === 'backward' ? 'backward' : 'forward',
            coverLayer: inferCoverLayer(reg.entity_id, coverMapping?.coverLayer),
            windowId: coverMapping?.windowId || null,
            linkedSensorId: coverMapping?.linkedSensorId || null
        };
    };

    const mappedRemotes = [
        ...remoteEntries.map(mapEntity),
        ...allRemoteEntries
            .filter(re => !remoteEntries.some(r => r.entity_id === re.entity_id))
            .map(mapEntity),
    ];

    const mappedSensors = sensorEntries.map(mapEntity);
    const mappedBinaries = binaryEntries.map(mapEntity);
    const mappedLocks = lockEntries.map(mapEntity);
    const mappedSwitches = switchEntries
        .filter((re) => !isLightExternalSwitchEntity(re.entity_id, lightSwitchIndex))
        .map(mapEntity);
    const mappedClimates = climateEntries.map(mapEntity).map(climate => {
        const cm = climateMappingById.get(climate.entity_id);
        const damperEntityId = cm?.damperEntityId || null;
        const damperStateObj = damperEntityId
            ? (stateById.get(damperEntityId) || null)
            : null;
        return { ...climate, damperEntityId, damperStateObj };
    });
    const climateDeviceIds = new Set(mappedClimates.map((c) => c.device_id).filter(Boolean));
    const extraPowerSwitches = safeRegistryEntities
        .filter((re) => (
            re?.entity_id?.startsWith('switch.')
            && re.device_id
            && climateDeviceIds.has(re.device_id)
            && !re.disabled_by
            && !mappedSwitches.some((s) => s.entity_id === re.entity_id)
        ))
        .map(mapEntity);
    const { climates: climatesWithPower, leftoverSwitches: pairedLeftover } = attachAcPowerSwitches(
        mappedClimates,
        [...mappedSwitches, ...extraPowerSwitches],
        safeAllEntities,
    );
    const leftoverSwitches = pairedLeftover.filter((sw) => mappedSwitches.some((s) => s.entity_id === sw.entity_id));

    // Filter Doors (Strict Sensor Mapping)
    const doorEntities = [
        ...mappedSensors.filter(s => s.sensorType === 'door'),
        ...mappedBinaries.filter(b => b.sensorType === 'door')
    ];

    return {
        lights: [
            ...sortByNaturalName(lightEntries.map((re) => presentLightWithSwitch(mapEntity(re), lightSwitchIndex))),
            ...mappedLocks,
        ],
        fans: fanEntries.map(mapEntity),
        climates: climatesWithPower,
        covers: (() => {
            const mapped = coverEntries.map(mapEntity);

            // Garage covers are handled exclusively in HomeAccess — exclude them here.
            // Shutters belong in the room section (sorted last). Window-grouped covers
            // must still show even when coverType was never set in admin — but each
            // entity_id must appear only once (windowId + shutter used to double-add).
            const included = mapped.filter((c) => {
                if (isMasterCover(c)) return true;
                if (c.coverType === 'garage') return false;
                if (c.windowId) return true;
                if (!c.coverType) return false;
                return true;
            });

            const nonShutters = included.filter((c) => c.coverType !== 'shutter');
            const shutters = included.filter((c) => c.coverType === 'shutter');

            return [...nonShutters, ...shutters];
        })(),
        cameras: [],
        sensors: mappedSensors,
        doors: doorEntities,
        switches: leftoverSwitches,
        automations: automationEntries.map(mapEntity),
        scripts: scriptEntries.map(mapEntity),
        booleans: booleanEntries.map(mapEntity),
        medias: mediaEntries.map(mapEntity).map(media => ({
            ...media,
            linkedRemote: findLinkedRemote(media, mappedRemotes),
        })),
        musicMedias: musicEntries.map(mapEntity).map(media => ({
            ...media,
            linkedRemote: findLinkedRemote(media, mappedRemotes),
        })),
    };
};

/** Temp/humidity shown on home room cards — same area membership as the room page. */
export function getRoomClimateSummary(
    room,
    registryDevices = [],
    registryEntities = [],
    allEntities = [],
    sensorMappings = [],
) {
    const packed = room?._entities || getRoomEntities(
        room,
        registryDevices,
        registryEntities,
        allEntities,
        sensorMappings,
    );
    const usable = (item) => {
        const state = item?.stateObj?.state;
        if (state == null || state === 'unavailable' || state === 'unknown') return false;
        if (item?.hidden_by || item?.disabled_by) return false;
        if (isAcCompanionClimateSensor(item.entity_id) && isStructureOnlyRegistryRow(item)) return false;
        return !Number.isNaN(parseFloat(state));
    };
    const pick = (type) => {
        const list = (packed.sensors || []).filter((s) => s.sensorType === type && usable(s));
        const aq = list.filter((s) => isAirQualityClimateSensor(s.entity_id));
        return aq.length ? aq : list;
    };
    const temps = pick('temperature');
    const humiditys = pick('humidity');

    let avgTemp = temps.length
        ? (temps.reduce((sum, s) => sum + parseFloat(s.stateObj.state), 0) / temps.length).toFixed(1)
        : null;
    if (avgTemp == null) {
        const climates = (packed.climates || []).filter(
            (c) => c.stateObj?.attributes?.current_temperature != null,
        );
        if (climates.length) {
            const sum = climates.reduce((s, c) => s + Number(c.stateObj.attributes.current_temperature), 0);
            avgTemp = (sum / climates.length).toFixed(1);
        }
    }
    let avgHum = humiditys.length
        ? (humiditys.reduce((sum, s) => sum + parseFloat(s.stateObj.state), 0) / humiditys.length).toFixed(0)
        : null;
    if (avgHum == null) {
        const climates = (packed.climates || []).filter(
            (c) => c.stateObj?.attributes?.current_humidity != null,
        );
        if (climates.length) {
            const sum = climates.reduce((s, c) => s + Number(c.stateObj.attributes.current_humidity), 0);
            avgHum = (sum / climates.length).toFixed(0);
        }
    }
    return { avgTemp, avgHum };
}
