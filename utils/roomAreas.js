/**
 * Room / sub-room layout — driven entirely by backend config (selected_areas).
 * Parent ↔ child links are set in AppBackendV1 admin (Floors & Rooms).
 */

function titleCaseWords(s) {
    return String(s || '')
        .replace(/_/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Rooms chosen in Floors & Rooms.
 * GET /api/config puts a Home Assistant-filtered copy in selected_areas and the
 * real admin list in selected_areas_saved. A short HA cache must not hide rooms.
 */
export function areasChosenInAdmin(badgeConfig) {
    const saved = Array.isArray(badgeConfig?.selected_areas_saved)
        ? badgeConfig.selected_areas_saved.filter((area) => area?.area_id)
        : [];
    const live = Array.isArray(badgeConfig?.selected_areas)
        ? badgeConfig.selected_areas.filter((area) => area?.area_id)
        : [];
    if (saved.length && saved.length >= live.length) return saved;
    if (live.length) return live;
    return saved;
}

/**
 * Apply a config payload without letting an empty or HA-filtered snapshot
 * erase the rooms already on screen. An explicit empty selection still clears.
 */
export function mergeIncomingBadgeConfig(prev, next) {
    if (!next || typeof next !== 'object' || Array.isArray(next)) return prev ?? null;
    const prevObj = prev && typeof prev === 'object' && !Array.isArray(prev) ? prev : null;
    const merged = prevObj ? { ...prevObj, ...next } : { ...next };
    const incoming = areasChosenInAdmin(next);
    const previous = areasChosenInAdmin(prevObj);
    const explicitlyCleared = Array.isArray(next.selected_areas)
        && next.selected_areas.length === 0
        && Array.isArray(next.selected_areas_saved)
        && next.selected_areas_saved.length === 0;
    if (!incoming.length && previous.length && !explicitlyCleared) {
        merged.selected_areas = prevObj.selected_areas;
        merged.selected_areas_saved = prevObj.selected_areas_saved;
        if (prevObj.room_parent_map) merged.room_parent_map = prevObj.room_parent_map;
        if (Array.isArray(prevObj.dashboard_area_ids)) merged.dashboard_area_ids = prevObj.dashboard_area_ids;
        return merged;
    }
    if (incoming.length) {
        merged.selected_areas = incoming;
        const liveCount = Array.isArray(next.selected_areas) ? next.selected_areas.length : 0;
        if (incoming.length > liveCount) {
            delete merged.room_parent_map;
            delete merged.dashboard_area_ids;
        }
    }
    return merged;
}

/** @returns {Map<string, string>} child area_id → parent area_id */
export function buildExplicitParentMap(badgeConfig = null) {
    const map = new Map();
    const selected = areasChosenInAdmin(badgeConfig);
    if (!selected.length) return map;

    const liveCount = Array.isArray(badgeConfig?.selected_areas) ? badgeConfig.selected_areas.length : 0;
    const parentMapIsComplete = liveCount > 0 && liveCount >= selected.length;
    if (parentMapIsComplete && badgeConfig?.room_parent_map && typeof badgeConfig.room_parent_map === 'object') {
        for (const [childId, parentId] of Object.entries(badgeConfig.room_parent_map)) {
            if (childId && parentId && childId !== parentId) {
                map.set(childId, parentId);
            }
        }
        if (map.size) return map;
    }

    for (const entry of selected) {
        if (!entry?.area_id) continue;

        if (entry.parent_area_id) {
            map.set(entry.area_id, entry.parent_area_id);
        }

        if (Array.isArray(entry.sub_areas)) {
            for (const sub of entry.sub_areas) {
                const subId = typeof sub === 'string' ? sub : sub?.area_id;
                if (subId) map.set(subId, entry.area_id);
            }
        }
    }

    return map;
}

/** @returns {Set<string>} sub-area area_ids (hidden from home grid) */
export function getSubAreaIds(badgeConfig = null) {
    return new Set(buildExplicitParentMap(badgeConfig).keys());
}

/**
 * True when cached home rooms all belong to this house's admin-selected areas.
 * Never treat the full Home Assistant area registry as the room list.
 */
export function roomsBelongToCurrentHome(rooms = [], registryAreas = [], badgeConfig = null) {
    if (!Array.isArray(rooms) || rooms.length === 0) return false;
    const selectedIds = new Set(
        areasChosenInAdmin(badgeConfig).map((a) => a?.area_id).filter(Boolean),
    );
    if (!selectedIds.size) return false;
    return rooms.every((r) => !r?.area_id || selectedIds.has(r.area_id));
}

/** Cached rooms that are in the admin Floors & Rooms selection for this house. */
export function cachedRoomsForHome(rooms = [], badgeConfig = null) {
    const selectedIds = new Set(
        areasChosenInAdmin(badgeConfig).map((a) => a?.area_id).filter(Boolean),
    );
    if (!selectedIds.size || !Array.isArray(rooms) || rooms.length === 0) return [];
    return rooms.filter((r) => r?.area_id && selectedIds.has(r.area_id));
}

/**
 * Only rooms chosen in the admin dashboard (selected_areas).
 * Never fall back to every Home Assistant area. Registry data is used to
 * enrich names/pictures when present, but a selected room is not dropped
 * just because the HA registry has not loaded yet.
 */
export function getSelectedAreasForDashboard(registryAreas = [], badgeConfig = null) {
    const allAreas = Array.isArray(registryAreas) ? registryAreas : [];
    const selected = areasChosenInAdmin(badgeConfig);

    if (!selected.length) {
        return [];
    }

    return selected
        .filter((sa) => sa?.area_id)
        .map((sa) => {
            const reg = allAreas.find((ra) => ra.area_id === sa.area_id);
            if (!reg) return { ...sa };
            return {
                ...reg,
                ...sa,
                name: sa.name || reg.name,
                picture: reg.picture || sa.picture || null,
            };
        });
}

/** Home dashboard grid: hide sub-areas configured in backend. */
export function filterParentRoomsForDashboard(rooms = [], _allAreas = [], badgeConfig = null) {
    const childIds = getSubAreaIds(badgeConfig);
    if (!childIds.size) return rooms;
    return rooms.filter((r) => !childIds.has(r.area_id));
}

/** Parent room + backend-configured sub-areas (for device count aggregation). */
export function getRoomAreaGroup(parentRoom, allAreas = [], badgeConfig = null) {
    if (!parentRoom) return [];
    const parentMap = buildExplicitParentMap(badgeConfig);
    const pool = getSelectedAreasForDashboard(allAreas, badgeConfig);
    const children = pool.filter((a) => parentMap.get(a.area_id) === parentRoom.area_id);
    return [parentRoom, ...children];
}

function getSubAreaLabel(parentRoom, child, badgeConfig) {
    const entry = badgeConfig?.selected_areas?.find((s) => s.area_id === child.area_id);
    if (entry?.sub_area_label) return entry.sub_area_label;

    const parentName = String(parentRoom?.name || parentRoom?.area_id || '').trim();
    const childName = String(child?.name || child?.area_id || '').trim();
    if (parentName && childName.toLowerCase().startsWith(`${parentName.toLowerCase()} `)) {
        return childName.slice(parentName.length).trim();
    }
    return childName || child?.area_id || 'Area';
}

/**
 * Tabs for RoomDetailView nav bar (backend-defined sub-rooms only).
 * @returns {{ key: string, label: string, area: object }[]}
 */
export function getRoomAreaTabs(parentRoom, allAreas = [], resolveDisplayName, badgeConfig = null) {
    if (!parentRoom) return [];

    const parentMap = buildExplicitParentMap(badgeConfig);
    const pool = getSelectedAreasForDashboard(allAreas, badgeConfig);
    const children = pool
        .filter((a) => parentMap.get(a.area_id) === parentRoom.area_id)
        .sort((a, b) => String(a.name || a.area_id).localeCompare(String(b.name || b.area_id)));

    if (!children.length) return [];

    const resolve = typeof resolveDisplayName === 'function'
        ? resolveDisplayName
        : (_id, name) => name;

    return [
        {
            key: parentRoom.area_id,
            label: 'Main',
            area: {
                ...parentRoom,
                name: resolve(parentRoom.area_id, parentRoom.name),
            },
        },
        ...children.map((child) => ({
            key: child.area_id,
            label: titleCaseWords(getSubAreaLabel(parentRoom, child, badgeConfig)),
            area: {
                ...child,
                name: resolve(child.area_id, child.name),
            },
        })),
    ];
}
