import { Platform } from 'react-native';
import { getHaToken } from './storage';
import {
    localAdminUrlFor,
    liveAdminUrlFor,
    markAdminFailoverLocal,
    markAdminFailoverLive,
} from '../services/connectionEndpoints';

function abortError(message = 'Aborted') {
    const err = new Error(message);
    err.name = 'AbortError';
    return err;
}

function usableResponse(res) {
    return !!res && (res.ok || res.status < 500);
}

/**
 * Authenticated fetch that can reach AppBackend on the house LAN when
 * Cloudflare / the internet is down. Live HTTPS and local HTTP are raced;
 * the first usable response wins so LAN still works with no internet and
 * cellular still works when the local IP is unreachable.
 */
export async function authFetch(url, options = {}, tokenOverride = null) {
    const token = tokenOverride || await getHaToken();
    const { timeoutMs = 12000, signal: callerSignal, ...rest } = options;
    const headers = {
        ...(rest.headers || {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
    };

    const startAttempt = (target) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onCallerAbort = () => controller.abort();
        if (callerSignal) {
            if (callerSignal.aborted) {
                clearTimeout(timer);
                return { abort() {}, disarm() {}, promise: Promise.reject(abortError()) };
            }
            callerSignal.addEventListener('abort', onCallerAbort, { once: true });
        }
        const promise = fetch(target, { ...rest, headers, signal: controller.signal })
            .finally(() => {
                clearTimeout(timer);
                if (callerSignal) callerSignal.removeEventListener('abort', onCallerAbort);
            });
        return {
            abort() { controller.abort(); },
            // Drop the timeout without aborting. On Android, aborting the losing
            // LAN/live race cancels every other in-flight fetch, including cameras.
            disarm() { clearTimeout(timer); },
            promise,
        };
    };

    const rememberWinner = (target) => {
        const localFromLive = localAdminUrlFor(url);
        const liveFromLocal = liveAdminUrlFor(url);
        const localTarget = localFromLive || (liveFromLocal ? url : '');
        if (localTarget && target === localTarget) markAdminFailoverLocal();
        else markAdminFailoverLive();
    };

    const pairUrl = localAdminUrlFor(url) || liveAdminUrlFor(url);
    if (!pairUrl || pairUrl === url) {
        return startAttempt(url).promise;
    }

    const a = startAttempt(url);
    const b = startAttempt(pairUrl);
    const wrap = (which, started) => started.promise.then(
        (r) => ({ which, r }),
        (e) => ({ which, e }),
    );

    const first = await Promise.race([wrap('a', a), wrap('b', b)]);
    if (callerSignal?.aborted) {
        a.abort();
        b.abort();
        throw abortError();
    }
    if (usableResponse(first.r)) {
        const loser = first.which === 'a' ? b : a;
        if (Platform.OS === 'android') loser.disarm();
        else loser.abort();
        rememberWinner(first.which === 'a' ? url : pairUrl);
        return first.r;
    }

    const second = await (first.which === 'a' ? wrap('b', b) : wrap('a', a));
    if (callerSignal?.aborted) {
        a.abort();
        b.abort();
        throw abortError();
    }
    if (second.r) {
        if (usableResponse(second.r)) rememberWinner(second.which === 'a' ? url : pairUrl);
        return second.r;
    }
    if (first.r) return first.r;
    throw second.e || first.e || abortError();
}
