import * as Device from 'expo-device';
import { Platform } from 'react-native';

const GENERIC = /^(iphone|ipad|ipod|android|phone|unknown device|unknown)$/i;

/**
 * "iPhone 16 Pro · Abdulmajeed's iPhone".
 * A generic "iPhone" from iOS is not repeated next to the model.
 */
export function formatDeviceLabel(modelName, deviceName, platform = Platform.OS) {
    const model = String(modelName || '').trim();
    const given = String(deviceName || '').trim();
    const ios = platform === 'ios'
        || /^iphone|^ipad|^ipod/i.test(model)
        || /^iphone|^ipad|^ipod/i.test(given);
    const parts = [];
    if (model) parts.push(model);
    else if (ios) parts.push('iPhone');
    else if (platform === 'android') parts.push('Android');

    const alreadyListed = parts.some((part) => part.toLowerCase() === given.toLowerCase());
    if (given && !GENERIC.test(given) && !alreadyListed) parts.push(given);
    if (ios && parts.length && !/^iphone|^ipad|^ipod/i.test(parts[0])) parts.unshift('iPhone');
    return parts.join(' · ') || (ios ? 'iPhone' : 'Phone');
}

export function currentDeviceLabel() {
    return formatDeviceLabel(Device.modelName, Device.deviceName, Platform.OS);
}
