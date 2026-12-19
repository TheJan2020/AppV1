/** Named automation toggles saved in the admin Automations page. A room shows a switch only when that page has a group for it. */

function sameArea(left, right) {
    const a = String(left || '').trim();
    const b = String(right || '').trim();
    return Boolean(a) && a === b;
}

export function automationToggleRows({ badgeConfig, areaId, allEntities = [] }) {
    const groups = Array.isArray(badgeConfig?.automation_groups)
        ? badgeConfig.automation_groups
        : [];
    const byId = new Map();
    for (const entity of allEntities) {
        if (entity?.entity_id) byId.set(entity.entity_id, entity);
    }
    return groups
        .filter((group) => (
            sameArea(group?.area_id, areaId)
            && String(group?.name || '').trim()
            && Array.isArray(group.entity_ids)
            && group.entity_ids.length > 0
        ))
        .map((group) => ({
            key: String(group.id || `${group.area_id}:${group.name}`),
            label: String(group.name).trim(),
            members: group.entity_ids.map((id) => {
                const stateObj = byId.get(id);
                return {
                    entity_id: id,
                    stateObj: stateObj || { state: 'unavailable', attributes: {} },
                };
            }),
        }));
}
