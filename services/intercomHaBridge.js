let unlockService = null;
const listeners = new Set();

export function setIntercomUnlockService(fn) {
    unlockService = typeof fn === 'function' ? fn : null;
    listeners.forEach((listener) => {
        try { listener(unlockService); } catch { /* ignore */ }
    });
}

export function getIntercomUnlockService() {
    return unlockService;
}

export function subscribeIntercomUnlockService(listener) {
    listeners.add(listener);
    return () => listeners.delete(listener);
}
