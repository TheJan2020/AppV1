/** Named automation toggles saved in the admin app. Until any group exists, the room keeps the area-based switch. */

export function houseHasAutomationGroups(badgeConfig) {
    const groups = badgeConfig?.automation_groups;
    if (!Array.isArray(groups)) return false;
    return groups.some((group) => (
        group?.area_id
        && String(group.name || '').trim()
        && Array.isArray(group.entity_ids)
        && group.entity_ids.length > 0
    ));
}

export function automationToggleRows({ badgeConfig, areaId, areaAutomations = [], allEntities = [] }) {
    if (houseHasAutomationGroups(badgeConfig)) {
        const byId = new Map();
        for (const entity of allEntities) {
            if (entity?.entity_id) byId.set(entity.entity_id, entity);
        }
        return badgeConfig.automation_groups
            .filter((group) => (
                group?.area_id === areaId
                && String(group.name || '').trim()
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
    if (!areaAutomations.length) return [];
    return [{ key: 'area-automations', label: 'Automations', members: areaAutomations }];
}
