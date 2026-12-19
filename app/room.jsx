import { useLocalSearchParams, useRouter, Stack } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { View, Text, ActivityIndicator, Platform } from 'react-native';
import { useState, useEffect, useRef, useMemo } from 'react';
import { HAService } from '../services/ha';
import RoomDetailView from '../components/DashboardV2/RoomDetailView';
import { peekRoomPageBootstrap } from '../utils/roomPageBootstrap';
import { setCoverHideEndMotion } from '../utils/coverWindows';
import { areasChosenInAdmin, mergeIncomingBadgeConfig } from '../utils/roomAreas';
import { mergeRegistryAreaStamps } from '../services/haBackendCache';
import { useRoomAreaEntities } from '../hooks/useRoomAreaEntities';
import { applyHaStateChangedEvent, applyClimateServiceToEntity, applyLightServiceToEntity, foldHaStateEvents, pushHaEvent, rememberLightCommand } from '../utils/haEntityMerge';
import { HA_STATUS, ADMIN_STATUS } from '../utils/haEntityHealth';
import { useHaSystemHealth } from '../hooks/useHaSystemHealth';
import { fetchEnrichedLightMappings } from '../utils/lightMappingsClient';
import { fetchAppRole, areaVisibleForRole } from '../services/appRole';
import { connectionConfigFromProfile, withFailoverUrls } from '../services/connectionEndpoints';
import { authFetch } from '../utils/authFetch';
import { StatusBar } from 'expo-status-bar';

/** Expo Router may pass repeated query keys as string[]. Normalize for area matching. */
const paramString = (v) => {
    if (v == null) return '';
    return Array.isArray(v) ? (v[0] ?? '') : String(v);
};

export default function RoomPage() {
    const params = useLocalSearchParams();
    const router = useRouter();
    const area_id = paramString(params.area_id);
    const name = paramString(params.name);
    const picture = paramString(params.picture);

    // Dashboard (rooms tab) stashes live HA data in roomPageBootstrap before navigating here
    // so we match the modal path: show the room immediately, then keep HAService in sync.
    const [initialPayload] = useState(() => peekRoomPageBootstrap(area_id, name));

    const [entities, setEntities] = useState(() => initialPayload?.entities ?? []);
    const [musicAssistantEntryIds, setMusicAssistantEntryIds] = useState(
        () => initialPayload?.musicAssistantEntryIds ?? []
    );
    const [badgeConfig, setBadgeConfig] = useState(() => initialPayload?.badgeConfig ?? null);
    const [appRole, setAppRole] = useState(() => initialPayload?.appRole ?? null);
    const [registryAreas, setRegistryAreas] = useState(() => initialPayload?.registryAreas ?? []);
    const [registryDevices, setRegistryDevices] = useState(() => initialPayload?.registryDevices ?? []);
    const [registryEntities, setRegistryEntities] = useState(() => initialPayload?.registryEntities ?? []);
    const [lightMappings, setLightMappings] = useState(() => initialPayload?.lightMappings ?? []);
    const [sensorMappings] = useState(() => initialPayload?.sensorMappings ?? []);
    const [entityVisibility] = useState(() => initialPayload?.entityVisibility ?? []);
    const [coverMappings, setCoverMappings] = useState(() => initialPayload?.coverMappings ?? []);
    const [coverWindows, setCoverWindows] = useState(() => initialPayload?.coverWindows ?? []);
    const [mediaMappings] = useState(() => initialPayload?.mediaMappings ?? []);
    const [climateMappings] = useState(() => initialPayload?.climateMappings ?? []);
    const [showPreferenceButton, setShowPreferenceButton] = useState(true);
    const [loading, setLoading] = useState(() => !initialPayload);
    const [haStatus, setHaStatus] = useState(
        () => (initialPayload ? HA_STATUS.CONNECTED : HA_STATUS.LOADING),
    );

    const service = useRef(null);
    const pendingStatesRef = useRef(new Map());
    const flushTimerRef = useRef(null);
    const watchIdsRef = useRef(null);
    const [connectionConfig, setConnectionConfig] = useState(() =>
        initialPayload
            ? {
                url: initialPayload.haUrl || initialPayload.haUrlLive || '',
                token: initialPayload.haToken || '',
                adminUrl: initialPayload.adminUrl || '',
                haUrlLive: initialPayload.haUrlLive || initialPayload.haUrl || '',
                haUrlLocal: initialPayload.haUrlLocal || '',
                adminUrlLocal: initialPayload.adminUrlLocal || '',
                loaded: true,
            }
            : { url: '', token: '', adminUrl: '', loaded: false }
    );

    useEffect(() => {
        loadConnectionConfig();
        SecureStore.getItemAsync('settings_show_preference_button').then(val => {
            if (val !== null) setShowPreferenceButton(val === 'true');
        });
    }, []);

    const loadConnectionConfig = async () => {
        try {
            // 1. Try active profile first
            const activeProfileId = await SecureStore.getItemAsync('ha_active_profile_id');
            const profilesJson = await SecureStore.getItemAsync('ha_profiles');

            if (activeProfileId && profilesJson) {
                const profiles = JSON.parse(profilesJson);
                const activeProfile = profiles.find(p => p.id === activeProfileId);
                if (activeProfile) {
                    setConnectionConfig(connectionConfigFromProfile(activeProfile));
                    return;
                }
            }

            setConnectionConfig(prev => ({
                url: prev.url || '',
                token: prev.token || '',
                adminUrl: prev.adminUrl || '',
                loaded: true,
            }));
        } catch (e) {
            console.log('Error loading connection config:', e);
            setConnectionConfig(prev => ({ ...prev, loaded: true }));
        }
    };

    useEffect(() => {
        if (!connectionConfig.loaded) return;
        const { url, token } = connectionConfig;
        const haUrl = connectionConfig.haUrlLive || url;

        if (!haUrl || !token) {
            setHaStatus(HA_STATUS.NOT_CONFIGURED);
            setLoading(false);
            return;
        }

        setHaStatus(HA_STATUS.LOADING);
        service.current = new HAService(haUrl, token, {
            fallbackUrl: connectionConfig.haUrlLocal,
        });
        service.current.connect();

        service.current.subscribe(data => {
            if (data.type === 'endpoint_switched') {
                setConnectionConfig((prev) => withFailoverUrls(prev, data));
                return;
            }
            if (data.type === 'connected') {
                setHaStatus(HA_STATUS.CONNECTED);
                Promise.all([
                    service.current.getStates(),
                    service.current.getAreaRegistry(),
                    service.current.getDeviceRegistry(),
                    service.current.getEntityRegistry(),
                    service.current.getConfigEntries().catch(() => []),
                ]).then(([states, areas, devices, regs, configEntries]) => {
                    setEntities(states || []);
                    setRegistryAreas(areas || []);
                    setRegistryDevices(devices || []);
                    setRegistryEntities((prev) => mergeRegistryAreaStamps(prev, regs || []));
                    const maIds = (Array.isArray(configEntries) ? configEntries : [])
                        .filter(e => e?.domain === 'music_assistant' && e?.entry_id)
                        .map(e => e.entry_id);
                    setMusicAssistantEntryIds(maIds);
                    setLoading(false);
                }).catch((e) => {
                    console.log('[RoomPage] Failed to load states/registries:', e);
                    setHaStatus(HA_STATUS.DISCONNECTED);
                    setLoading(false);
                });
            } else if (data.type === 'auth_failed') {
                console.log('[RoomPage] HA auth failed:', data.message);
                setHaStatus(HA_STATUS.AUTH_FAILED);
                setLoading(false);
            } else if (data.type === 'disconnected') {
                setHaStatus(HA_STATUS.DISCONNECTED);
            } else if (data.type === 'state_changed' && data.event?.data) {
                const eventData = data.event.data;
                const newState = eventData.new_state;
                if (!newState) return;
                const applyOne = (prev) => {
                    const index = prev.findIndex((e) => e.entity_id === newState.entity_id);
                    if (index !== -1) {
                        const next = [...prev];
                        next[index] = applyHaStateChangedEvent(prev[index], eventData);
                        return next;
                    }
                    return [...prev, newState];
                };
                // iPhone updates immediately. Android groups a burst of HA events
                // into one redraw so the room does not rebuild on every light tick.
                if (Platform.OS !== 'android') {
                    setEntities(applyOne);
                    return;
                }
                const watch = watchIdsRef.current;
                if (watch && watch.size > 0 && !watch.has(newState.entity_id)) return;
                pushHaEvent(pendingStatesRef.current, eventData);
                if (flushTimerRef.current) return;
                flushTimerRef.current = setTimeout(() => {
                    flushTimerRef.current = null;
                    const batch = pendingStatesRef.current;
                    pendingStatesRef.current = new Map();
                    if (!batch.size) return;
                    setEntities((prev) => {
                        let next = prev;
                        batch.forEach((events) => {
                            const state = events?.[events.length - 1]?.new_state;
                            if (!state?.entity_id) return;
                            const index = next.findIndex((e) => e.entity_id === state.entity_id);
                            if (next === prev) next = prev.slice();
                            if (index !== -1) next[index] = foldHaStateEvents(next[index], events);
                            else next.push(foldHaStateEvents(null, events));
                        });
                        return next;
                    });
                }, 400);
            }
        });

        return () => {
            if (flushTimerRef.current) {
                clearTimeout(flushTimerRef.current);
                flushTimerRef.current = null;
            }
            pendingStatesRef.current = new Map();
            if (service.current) {
                if (service.current.disconnect) {
                    service.current.disconnect();
                } else {
                    service.current.socket?.close();
                }
            }
        };
    }, [connectionConfig.loaded, connectionConfig.url, connectionConfig.token, connectionConfig.haUrlLive, connectionConfig.haUrlLocal]);

    useEffect(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl || badgeConfig) return;

        const adminUrl = connectionConfig.adminUrl;
        const configUrl = (adminUrl.endsWith('/') ? `${adminUrl}api/config` : `${adminUrl}/api/config`) + `?t=${Date.now()}`;

        authFetch(configUrl, { headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' } }, connectionConfig.token)
            .then(res => res.json())
            .then((data) => {
                setCoverHideEndMotion(data?.cover_hide_end_motion);
                setBadgeConfig((prev) => mergeIncomingBadgeConfig(prev, data));
            })
            .catch(e => console.log('[RoomPage] Error loading admin config:', e));
    }, [connectionConfig.loaded, connectionConfig.adminUrl, badgeConfig]);

    // Curtain mappings (Forward/Backward, window, layer) were only a snapshot taken
    // when the room opened. If it was empty or stale, windows and reversed curtains
    // behaved wrongly until the app restarted. Always load a fresh copy here.
    useEffect(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) return undefined;
        const adminUrl = connectionConfig.adminUrl;
        const coverUrl = `${adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`}api/covers?t=${Date.now()}`;
        const abort = new AbortController();
        authFetch(coverUrl, { signal: abort.signal, headers: { 'Cache-Control': 'no-cache' } }, connectionConfig.token)
            .then((res) => res.json())
            .then((data) => {
                if (data?.success && Array.isArray(data.covers)) {
                    setCoverMappings(data.covers);
                    setCoverWindows(Array.isArray(data.windows) ? data.windows : []);
                }
            })
            .catch((e) => {
                if (e?.name !== 'AbortError') console.log('[RoomPage] Cover mappings error:', e?.message || e);
            });
        return () => abort.abort();
    }, [connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token]);

    useEffect(() => {
        if (appRole || !connectionConfig.loaded || !connectionConfig.adminUrl) return undefined;
        let cancelled = false;
        (async () => {
            let userId = '';
            let username = '';
            try {
                const raw = await SecureStore.getItemAsync('logged_in_user');
                const user = raw ? JSON.parse(raw) : null;
                userId = user?.userId || user?.id || '';
                username = user?.username || user?.name || '';
            } catch {
                // ignore
            }
            const role = await fetchAppRole({
                adminUrl: connectionConfig.adminUrl,
                token: connectionConfig.token,
                userId,
                username,
            });
            if (!cancelled) setAppRole(role);
        })();
        return () => { cancelled = true; };
    }, [appRole, connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token]);

    useEffect(() => {
        if (!appRole || appRole.roleId === 'pending' || !area_id) return;
        if (!areasChosenInAdmin(badgeConfig).length) return;
        if (!areaVisibleForRole(area_id, appRole, badgeConfig)) {
            router.back();
        }
    }, [appRole, area_id, badgeConfig, router]);

    useEffect(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) return;

        const adminUrl = connectionConfig.adminUrl;
        const baseUrl = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;

        fetchEnrichedLightMappings(baseUrl, authFetch)
            .then(data => {
                if (Array.isArray(data)) {
                    setLightMappings(data);
                }
            })
            .catch(e => console.log('[RoomPage] Error loading light mappings:', e));
    }, [connectionConfig.loaded, connectionConfig.adminUrl]);

    const systemHealth = useHaSystemHealth({
        entities,
        haStatus,
        adminStatus: connectionConfig.adminUrl ? ADMIN_STATUS.OK : ADMIN_STATUS.UNKNOWN,
    });

    const handleToggle = (domain, serviceName, data) => {
        if (!systemHealth.canControlHa) {
            return Promise.reject(new Error('Home Assistant is not connected'));
        }
        if (domain === 'light' && data?.entity_id) {
            rememberLightCommand(data.entity_id, serviceName, data);
            pendingStatesRef.current.delete(data.entity_id);
            setEntities((prev) =>
                prev.map((e) =>
                    e.entity_id === data.entity_id
                        ? applyLightServiceToEntity(e, serviceName, data)
                        : e,
                ),
            );
        }
        if ((domain === 'switch' || domain === 'input_boolean') && data?.entity_id) {
            pendingStatesRef.current.delete(data.entity_id);
            setEntities((prev) =>
                prev.map((e) => {
                    if (e.entity_id !== data.entity_id) return e;
                    let state = e.state;
                    if (serviceName === 'turn_on') state = 'on';
                    else if (serviceName === 'turn_off') state = 'off';
                    else if (serviceName === 'toggle') state = e.state === 'on' ? 'off' : 'on';
                    else return e;
                    return { ...e, state };
                }),
            );
        }
        if (domain === 'climate' && data?.entity_id) {
            setEntities((prev) =>
                prev.map((e) =>
                    e.entity_id === data.entity_id
                        ? applyClimateServiceToEntity(e, serviceName, data)
                        : e,
                ),
            );
        }
        return service.current?.callService(domain, serviceName, data);
    };

    const room = useMemo(() => ({ area_id, name, picture }), [area_id, name, picture]);

    const {
        areaTabs,
        activeAreaKey,
        setActiveAreaKey,
        lights,
        fans,
        climates,
        covers,
        medias,
        musicMedias,
        cameras,
        sensors,
        doors,
        switches,
        automations,
        scripts,
        booleans,
    } = useRoomAreaEntities({
        room,
        registryAreas,
        registryDevices,
        registryEntities,
        allEntities: entities,
        sensorMappings,
        visibilityRows: entityVisibility,
        coverMappings,
        mediaMappings,
        climateMappings,
        musicAssistantEntryIds,
        badgeConfig,
        appRole,
    });

    useEffect(() => {
        if (Platform.OS !== 'android') return;
        const ids = new Set();
        const add = (list) => {
            if (!Array.isArray(list)) return;
            for (const item of list) {
                const id = item?.entity_id;
                if (id) ids.add(id);
                const members = item?.stateObj?.attributes?.entity_id;
                if (Array.isArray(members)) members.forEach((member) => ids.add(member));
            }
        };
        add(lights);
        add(fans);
        add(climates);
        add(covers);
        add(medias);
        add(musicMedias);
        add(cameras);
        add(sensors);
        add(doors);
        add(switches);
        add(automations);
        add(scripts);
        add(booleans);
        const areas = new Set();
        if (area_id) areas.add(area_id);
        (areaTabs || []).forEach((tab) => {
            if (tab?.key) areas.add(tab.key);
        });
        const deviceArea = new Map();
        for (const device of registryDevices || []) {
            if (device?.id && device.area_id) deviceArea.set(device.id, device.area_id);
        }
        for (const reg of registryEntities || []) {
            if (!reg?.entity_id) continue;
            const area = reg.area_id || deviceArea.get(reg.device_id);
            if (area && areas.has(area)) ids.add(reg.entity_id);
        }
        watchIdsRef.current = ids;
    }, [
        area_id, areaTabs, lights, fans, climates, covers, medias, musicMedias,
        cameras, sensors, doors, switches, automations, scripts, booleans,
        registryDevices, registryEntities,
    ]);

    if (loading) {
        return (
            <View style={{ flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center' }}>
                <ActivityIndicator size="large" color="#8947ca" />
            </View>
        );
    }

    return (
        <View style={{ flex: 1, backgroundColor: '#000' }}>
            <Stack.Screen options={{ headerShown: false }} />
            <StatusBar style="light" />
            <RoomDetailView
                room={room}
                areaTabs={areaTabs}
                activeAreaKey={activeAreaKey}
                onSelectArea={setActiveAreaKey}
                lights={lights}
                fans={fans}
                covers={covers}
                climates={climates}
                medias={medias}
                musicMedias={musicMedias}
                cameras={cameras}
                sensors={sensors}
                doors={doors}
                switches={switches}
                automations={automations}
                scripts={scripts}
                booleans={booleans}
                allEntities={entities}
                onToggle={handleToggle}
                onClose={() => router.back()}
                isModal={false}
                lightMappings={lightMappings}
                mediaMappings={mediaMappings}
                adminUrl={connectionConfig.adminUrl}
                haUrl={connectionConfig.url}
                haToken={connectionConfig.token}
                showPreferenceButton={showPreferenceButton}
                coverWindows={coverWindows}
                musicAssistantEntryIds={musicAssistantEntryIds}
                browseMedia={(entityId, mediaContentType, mediaContentId) =>
                    service.current?.browseMedia?.(entityId, mediaContentType, mediaContentId)
                }
                callServiceWithResponse={(domain, serviceName, serviceData) =>
                    service.current?.callService?.(domain, serviceName, serviceData, { returnResponse: true })
                }
                systemHealthBanner={systemHealth.banner}
                canControlHa={systemHealth.canControlHa}
                appRole={appRole}
                badgeConfig={badgeConfig}
            />
        </View>
    );
}
