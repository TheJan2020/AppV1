import { useEffect, useState } from 'react';
import { preferReachableLan, stripSlash } from '../services/connectionEndpoints';

/**
 * If the phone can reach the house LAN, switch dashboard media (Frigate
 * snapshots, MJPEG, event clips, HA camera proxy) onto the local IPs.
 * Bumps a counter so screens re-read FrigateService after the switch.
 */
export function useLanMediaRoute(connectionConfig, setConnectionConfig, frigateServiceRef) {
    const [mediaEpoch, setMediaEpoch] = useState(0);

    useEffect(() => {
        if (!connectionConfig?.loaded) return undefined;
        let cancelled = false;
        preferReachableLan(connectionConfig).then((next) => {
            if (cancelled || next === connectionConfig) return;
            const svc = frigateServiceRef?.current;
            if (svc) {
                const admin = stripSlash(next.adminUrl);
                const ha = stripSlash(next.url);
                if (admin) svc.adminUrl = admin;
                if (ha) svc.haUrl = ha;
            }
            setConnectionConfig(next);
        }).catch(() => {});
        return () => { cancelled = true; };
    }, [
        connectionConfig?.loaded,
        connectionConfig?.adminUrlLocal,
        connectionConfig?.haUrlLocal,
        connectionConfig?.token,
        setConnectionConfig,
    ]);

    useEffect(() => {
        const svc = frigateServiceRef?.current;
        if (!svc) return;
        const admin = stripSlash(connectionConfig?.adminUrl);
        const ha = stripSlash(connectionConfig?.url);
        let changed = false;
        if (admin && svc.adminUrl !== admin) {
            svc.adminUrl = admin;
            changed = true;
        }
        if (ha && svc.haUrl !== ha) {
            svc.haUrl = ha;
            changed = true;
        }
        if (changed) setMediaEpoch((n) => n + 1);
    }, [connectionConfig?.adminUrl, connectionConfig?.url, connectionConfig?.loaded, frigateServiceRef]);

    return mediaEpoch;
}
