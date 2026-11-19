/**
 * Name shown in the app for a Home Assistant entity.
 * A device rename (name_by_user) updates the registry immediately, while
 * state.attributes.friendly_name can keep the old device name until the
 * next state change. Prefer the registry.
 */
export function haEntityDisplayName({ entityId, state, registryEntity, device } = {}) {
    const custom = String(registryEntity?.name || '').trim();
    if (custom) return custom;

    const deviceName = String(device?.name_by_user || device?.name || '').trim();
    const original = String(registryEntity?.original_name || '').trim();
    if (deviceName && original) {
        if (original.toLowerCase().startsWith(deviceName.toLowerCase())) return original;
        return `${deviceName} ${original}`;
    }

    const friendly = String(state?.attributes?.friendly_name || '').trim();
    const rawDevice = String(device?.name || '').trim();
    const renamed = String(device?.name_by_user || '').trim();
    if (renamed && rawDevice && friendly.toLowerCase().startsWith(rawDevice.toLowerCase())) {
        return renamed + friendly.slice(rawDevice.length);
    }

    return friendly || original || deviceName || String(entityId || '');
}
