import { useRef, useState, useEffect, useMemo, useCallback, useContext } from 'react';
import FrigateCameraModal from '../components/DashboardV2/FrigateCameraModal';
import NotificationModal from '../components/DashboardV2/NotificationModal';
import ButlerVoiceModal from '../components/DashboardV2/ButlerVoiceModal';
// Intercom disabled for now.
// import { setIntercomUnlockService } from '../services/intercomHaBridge';
import { canOpenButlerCall, requestButlerMicPermission, runButlerBackgroundSetup } from '../services/butler/openButlerCall';
import { registerForPushNotificationsAsync } from '../services/notifications';
import { startSceneWidgetSync, syncSceneWidgetScenes, isWidgetControl } from '../services/sceneWidget';
import { getButlerBackendUrl } from '../utils/butlerBackend';
import { fetchEnrichedLightMappings } from '../utils/lightMappingsClient';
import { CF } from '../utils/typography';
import AlertNotificationModal from '../components/DashboardV2/AlertNotificationModal';
import SecurityAlertModal from '../components/DashboardV2/SecurityAlertModal';

import { MaterialCommunityIcons } from '@expo/vector-icons';
import { View, Text, StyleSheet, ScrollView, TouchableOpacity, AppState, Alert, Modal, TextInput, ActivityIndicator, Platform } from 'react-native';
import HomeCameraStrip from '../components/DashboardV2/HomeCameraStrip';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import HeaderV2 from '../components/DashboardV2/HeaderV2';
import AccountSwitcherModal from '../components/DashboardV2/AccountSwitcherModal';
import StatusBadges from '../components/DashboardV2/StatusBadges';
import ActiveUsersSheetModal from '../components/DashboardV2/ActiveUsersSheetModal';
import { useActiveUsers } from '../hooks/useActiveUsers';
import useCoalescedValue from '../hooks/useCoalescedValue';
import LocksModal from '../components/DashboardV2/LocksModal';
import DevicesToggleModal from '../components/DashboardV2/DevicesToggleModal';
import SettingsView from '../components/DashboardV2/SettingsView';
import { HAService } from '../services/ha';
import { Stack, useRouter, useLocalSearchParams, useFocusEffect, useIsFocused } from 'expo-router';
import { ensureAccountsMigrated } from '../services/accounts';
import * as Haptics from 'expo-haptics';
import NetworkModal from '../components/DashboardV2/NetworkModal';
import QuickScenes from '../components/DashboardV2/QuickScenes';
import DraggableRoomList from '../components/DashboardV2/DraggableRoomList';
import RoomsList from '../components/DashboardV2/RoomsList';
import { formatFloorLabel } from '../utils/floorLabel';
import { leadingEdge, leadingPadding } from '../utils/layoutDirection';
import CamerasList from '../components/DashboardV2/CamerasList';
import FrigateEventsFeed from '../components/DashboardV2/FrigateEventsFeed';
import { buildEntityMap } from '../components/DashboardV2/CameraSensorOverlay';
import TabBar from '../components/DashboardV2/TabBar';
import TabletSidebar from '../components/DashboardV2/TabletSidebar';
import useDeviceType from '../hooks/useDeviceType';
import useNotifications from '../hooks/useNotifications';
import RoomSheet from '../components/DashboardV2/RoomSheet';
import HomeAccess from '../components/DashboardV2/HomeAccess';
import BrainView from '../components/DashboardV2/BrainView';

import { FrigateService } from '../services/frigate';
import * as SecureStore from 'expo-secure-store';
import { startHeartbeat, stopHeartbeat, updateAppState } from '../services/heartbeat';
import { getRoomEntities, getEntityIdsForAreaIds, explicitVisibilityRows } from '../utils/roomHelpers';
import { haEntityDisplayName } from '../utils/haEntityName';
import { isClimatePoweredOn, collectRoomClimatesForModal } from '../utils/acPowerSwitch';
import { isCoverUiOpen, setCoverHideEndMotion } from '../utils/coverWindows';
import {
    countActiveCountableLights,
    filterCountableLights,
} from '../utils/lightCapabilities';
import {
    filterParentRoomsForDashboard,
    getRoomAreaGroup,
    getSelectedAreasForDashboard,
    cachedRoomsForHome,
    mergeIncomingBadgeConfig,
} from '../utils/roomAreas';
import { filterHomeLocks, readHomeAccessFromConfig } from '../utils/homeAccess';
import { doorOpenScripts, lockModalContactSensors } from '../utils/haHouseDevices';
import {
    fetchAppRole,
    fetchRoleCameras,
    canShowScreen,
    roleCanSeeCameras,
    filterHomeCameraIds,
    filterCamerasForRole,
    filterRoomsForRole,
    areaAllowedForRole,
    canEnterRoom,
    selectedCameraIdsForRole,
    camerasForRoleDisplay,
    frigateCamerasOnly,
    hasAppUserIdentity,
} from '../services/appRole';
import { fetchBackendHaSnapshot, applyBackendHaSnapshot, fetchLockStates, mergeEntitySlice, mergeRegistryAreaStamps } from '../services/haBackendCache';
import { setRoomPageBootstrap, clearRoomPageBootstrap } from '../utils/roomPageBootstrap';
import { applyHaStateChangedEvent, applyClimateServiceToEntity, applyLightServiceToEntity, foldHaStateEvents, pushHaEvent, rememberLightCommand } from '../utils/haEntityMerge';
import { HA_STATUS, ADMIN_STATUS, isBadEntityState } from '../utils/haEntityHealth';
import { useHaSystemHealth } from '../hooks/useHaSystemHealth';
import HaSystemBanner from '../components/DashboardV2/HaSystemBanner';
import { NotifContext } from '../services/NotifContext';
import { logOperationalIssue } from '../utils/devLog';
import {
    loadDashboardSnapshot,
    saveDashboardSnapshot,
    applyDashboardSnapshot,
    bootValue,
    peekBootProfile,
    peekDashboardSnapshot,
    rememberBootProfile,
    resetHomeDashboardState,
    startBackgroundBoot,
    toHaHttpUrl,
} from '../utils/dashboardCache';
import { loadHaProfiles, saveHaProfiles, mergeActiveProfileUrls } from '../utils/storage';
import {
    connectionConfigFromProfile,
    connectionConfigFromBoot,
    withFailoverUrls,
} from '../services/connectionEndpoints';
import { probeDashboard, applyBootstrapHaToConfig } from '../services/homeBootstrap';
import { persistRoomOrder, loadLocalRoomOrder, saveLocalRoomOrder, parentIdsFromConfig, mergeRoomOrder, sameRoomOrder } from '../services/roomOrder';
import { authFetch } from '../utils/authFetch';
import { useLanMediaRoute } from '../hooks/useLanMediaRoute';
import {
    disableCamerasGlobally as disableCamerasGloballyApi,
    requestEnableCameras as requestEnableCamerasApi,
    verifyEnableCameras as verifyEnableCamerasApi,
} from '../services/cameraVisibility';

const EMPTY_CAMERA_SENSORS = {};

export default function DashboardV2() {
    const router = useRouter();
    const { userName: userNameParam, userId: userIdParam, switchKey: switchKeyParam } = useLocalSearchParams();
    const userName = Array.isArray(userNameParam) ? userNameParam[0] : userNameParam;
    const userId = Array.isArray(userIdParam) ? userIdParam[0] : userIdParam;
    const switchKey = Array.isArray(switchKeyParam) ? switchKeyParam[0] : switchKeyParam;
    const { isTablet, isLandscape, columns } = useDeviceType();
    const homeRoomColumns = isTablet ? 6 : 2;
    // Phones stay portrait. Android landscape is the tablet.
    const androidTabletLayout = Platform.OS === 'android' && (isLandscape || isTablet);
    const androidRoomColumns = isLandscape ? 3 : 2;
    const androidHomeRoomColumns = isLandscape ? 6 : 2;
    const homeColumns = (isTablet || androidTabletLayout) ? 4 : 2;
    const cameraColumns = (isTablet || androidTabletLayout) ? (isLandscape ? 3 : 2) : 2;

    const bootProf = peekBootProfile();
    const [bootReady, setBootReady] = useState(() => !!(peekDashboardSnapshot() || bootProf));

    // Config State
    const [connectionConfig, setConnectionConfig] = useState(() => connectionConfigFromBoot(bootProf));
    const connectionConfigRef = useRef(connectionConfig);
    connectionConfigRef.current = connectionConfig;
    const [haStatus, setHaStatus] = useState(HA_STATUS.LOADING);
    const [adminStatus, setAdminStatus] = useState(ADMIN_STATUS.UNKNOWN);
    const [registryReady, setRegistryReady] = useState(() => {
        const areas = bootValue('registryAreas', []);
        return Array.isArray(areas) && areas.length > 0;
    });

    const service = useRef(null);
    const frigateService = useRef(null); // Frigate Service Ref
    const mediaEpoch = useLanMediaRoute(connectionConfig, setConnectionConfig, frigateService);
    const profileIdRef = useRef(bootProf?.profileId || null);
    const roomOrderSavingRef = useRef(false);
    const homeKeyRef = useRef(`${bootProf?.profileId || ''}::${toHaHttpUrl(bootProf?.url || '').replace(/\/+$/, '').toLowerCase()}`);
    const haLiveRef = useRef(false);
    const haConnectGenRef = useRef(0);
    const dashboardFocusedRef = useRef(true);
    const androidFlushDelayRef = useRef(200);
    const androidUnfocusedDelayRef = useRef(1000);
    androidFlushDelayRef.current = isTablet ? 500 : 200;
    androidUnfocusedDelayRef.current = isTablet ? 1500 : 1000;
    const pendingEntityEventsRef = useRef(new Map());
    const entityFlushRef = useRef(null);
    const flushEntityBatchRef = useRef(() => {});
    const saveTimerRef = useRef(null);
    /**
     * Guards against overlapping loadConnectionConfig() calls. Account switching
     * can trigger this function from several places almost simultaneously
     * (handleAccountSwitched's direct call, the switchKey effect it also
     * triggers via router.setParams, and useFocusEffect firing on regained
     * focus). Without this guard, two overlapping runs could race — one
     * call's resetHomeDashboardState/HAService.disconnectAll() wiping state
     * that the other call just populated — which is why rooms/entities would
     * sometimes fail to (re)load after switching accounts.
     */
    const loadConnectionInFlightRef = useRef(false);
    const loadConnectionPendingRef = useRef(false);
    const roleFetchGenRef = useRef(0);
    const snapshotRef = useRef(null);

    const [entities, setEntities] = useState(() => bootValue('entities', []));
    // Room cards rebuild from every HA tick. On Android that redraws the
    // tablet grid several times a second. iOS still uses each tick.
    const entitiesForHomeStats = useCoalescedValue(
        entities,
        Platform.OS === 'android' ? (isTablet ? 1200 : 700) : 0,
    );
    // Locks, garages, and door scripts stay live. Temperature and light
    // chatter should not rebuild those pills.
    const homeDeviceKey = useMemo(() => {
        let key = '';
        for (let i = 0; i < entities.length; i++) {
            const e = entities[i];
            const id = e?.entity_id || '';
            const doorSensor = id.startsWith('binary_sensor.')
                && (id.includes('door') || id.includes('contact') || id.includes('window') || id.includes('lock'));
            if (!id.startsWith('lock.') && !id.startsWith('cover.') && !id.startsWith('script.') && !doorSensor) continue;
            key += id + '\0' + (e.state || '') + '\0' + (e.attributes?.current_position ?? '') + '\n';
        }
        return key;
    }, [entities]);
    const screenFocused = useIsFocused();
    dashboardFocusedRef.current = screenFocused;
    flushEntityBatchRef.current = () => {
        if (entityFlushRef.current) {
            clearTimeout(entityFlushRef.current);
            entityFlushRef.current = null;
        }
        const batch = pendingEntityEventsRef.current;
        if (!batch.size) return;
        pendingEntityEventsRef.current = new Map();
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
    };
    useEffect(() => {
        if (Platform.OS !== 'android' || !screenFocused) return;
        flushEntityBatchRef.current();
    }, [screenFocused]);
    const [cityName, setCityName] = useState(() => bootValue('cityName', 'Home'));
    const [badgeConfig, setBadgeConfig] = useState(() => bootValue('badgeConfig', null));
    const [currentFloor, setCurrentFloor] = useState(null);
    const [activeTab, setActiveTab] = useState('home');
    const [cctvView, setCctvView] = useState('cameras'); // 'cameras' | 'events'
    const [allowedScreens, setAllowedScreens] = useState(null);
    const [appRole, setAppRole] = useState(null);
    const [rolesLoading, setRolesLoading] = useState(true);
    const [frigateCameras, setFrigateCameras] = useState(() => bootValue('frigateCameras', []));
    const [haCameras, setHaCameras] = useState([]);
    const [backendCameras, setBackendCameras] = useState(null);
    const [userHomeCameras, setUserHomeCameras] = useState(null);
    /** First Frigate config fetch finished (success or fail) — camera strip uses skeleton until then to avoid a blank gap. */
    const [frigateConfigResolved, setFrigateConfigResolved] = useState(false);
    /** Owner-controlled global switch — when false, cameras are hidden from every account/device. */
    const [camerasGloballyEnabled, setCamerasGloballyEnabled] = useState(true);
    const [roleCameraAccess, setRoleCameraAccess] = useState(null);
    const [isHaOwner, setIsHaOwner] = useState(false);
    const [cameraTogglingOff, setCameraTogglingOff] = useState(false);
    const [showEnableCamerasModal, setShowEnableCamerasModal] = useState(false);
    const [enableCamerasStep, setEnableCamerasStep] = useState('request'); // 'request' | 'code'
    const [enableCamerasCode, setEnableCamerasCode] = useState('');
    const [enableCamerasBusy, setEnableCamerasBusy] = useState(false);
    const [enableCamerasError, setEnableCamerasError] = useState('');
    const [selectedFrigateCamera, setSelectedFrigateCamera] = useState(null);
    const [showFrigateModal, setShowFrigateModal] = useState(false);
    const [showNetworkModal, setShowNetworkModal] = useState(false);
    const [showAccountSwitcher, setShowAccountSwitcher] = useState(false);
    const [showActiveUsers, setShowActiveUsers] = useState(false);
    const [roomTrackingLookup, setRoomTrackingLookup] = useState(() => bootValue('roomTrackingLookup', {}));

    // Settings State
    const [showFamily, setShowFamily] = useState(false);
    const [autoRoomVisit, setAutoRoomVisit] = useState(true);
    const [autoRoomResume, setAutoRoomResume] = useState(true);
    const [showPreferenceButton, setShowPreferenceButton] = useState(true);

    const haHttpUrl = useMemo(() => {
        if (connectionConfig.url) return toHaHttpUrl(connectionConfig.url);
        return bootValue('haHttpUrl', '');
    }, [connectionConfig.url]);


    // Room Reordering State
    const [savedRoomOrder, setSavedRoomOrder] = useState([]);
    const [isReorderMode, setIsReorderMode] = useState(false);
    const [aiTabVisited, setAiTabVisited] = useState(false);

    // Track when AI tab is first visited (keeps it mounted after)
    useEffect(() => {
        if (activeTab === 'ai' && !aiTabVisited) setAiTabVisited(true);
    }, [activeTab]);

    useEffect(() => {
        (async () => {
            try {
                const [
                    showFamilyVal,
                    autoVisitVal,
                    autoResumeVal,
                    prefBtnVal,
                ] = await Promise.all([
                    SecureStore.getItemAsync('settings_show_family'),
                    SecureStore.getItemAsync('settings_auto_room_visit'),
                    SecureStore.getItemAsync('settings_auto_room_resume'),
                    SecureStore.getItemAsync('settings_show_preference_button'),
                ]);
                if (showFamilyVal !== null) setShowFamily(showFamilyVal === 'true');
                if (autoVisitVal !== null) setAutoRoomVisit(autoVisitVal === 'true');
                if (autoResumeVal !== null) setAutoRoomResume(autoResumeVal === 'true');
                if (prefBtnVal !== null) setShowPreferenceButton(prefBtnVal === 'true');
                const bootOrder = await loadLocalRoomOrder(bootProf?.profileId || profileIdRef.current);
                if (Array.isArray(bootOrder) && bootOrder.length) setSavedRoomOrder(bootOrder);
            } catch (e) {
                console.log('[Dashboard] Settings load error:', e);
            }
        })();

        void (async () => {
            await startBackgroundBoot();
            await loadConnectionConfig();
            setBootReady(true);
            void getButlerBackendUrl();
        })();
    }, []);

    const loadConnectionConfig = async () => {
        // De-dupe overlapping calls (see loadConnectionInFlightRef comment above).
        if (loadConnectionInFlightRef.current) {
            loadConnectionPendingRef.current = true;
            return;
        }
        loadConnectionInFlightRef.current = true;
        try {
            // 1. Try to load from Profiles first
            const [activeProfileId, profiles] = await Promise.all([
                SecureStore.getItemAsync('ha_active_profile_id'),
                loadHaProfiles(),
            ]);

            if (activeProfileId && profiles.length) {
                const activeProfile = profiles.find(p => p.id === activeProfileId);

                if (activeProfile) {
                    const cfg = connectionConfigFromProfile(activeProfile);
                    const nextHomeKey = `${activeProfileId}::${toHaHttpUrl(cfg.url).replace(/\/+$/, '').toLowerCase()}`;
                    const homeChanged = !!profileIdRef.current && profileIdRef.current !== activeProfileId;
                    const dashboardUiSetters = {
                        setEntities,
                        setCityName,
                        setRegistryDevices,
                        setRegistryEntities,
                        setRegistryAreas,
                        setRegistryFloors,
                        setBadgeConfig,
                        setAllowedQuickScenes,
                        setSelectedLockIds,
                        setSelectedCoverIds,
                        setLockPassageConfigs,
                        setLightMappings,
                        setMediaMappings,
                        setSensorMappings,
                        setCoverMappings,
                        setCoverWindows,
                        setClimateMappings,
                        setFrigateCameras,
                        setRoomTrackingLookup,
                        setMusicAssistantEntryIds,
                        setAlertRules,
                        setCachedHomeRooms,
                    };

                    console.log('[Dashboard] Loaded active profile:', activeProfile.name);
                    if (homeChanged) {
                        haLiveRef.current = false;
                        haConnectGenRef.current += 1;
                        if (saveTimerRef.current) {
                            clearTimeout(saveTimerRef.current);
                            saveTimerRef.current = null;
                        }
                        HAService.disconnectAll();
                        resetHomeDashboardState(dashboardUiSetters);
                        setRolesLoading(true);
                        setAppRole(null);
                        setAllowedScreens(null);
                        setFrigateConfigResolved(false);
                        setRegistryReady(false);
                        setHaCameras([]);
                        setBackendCameras(null);
                        setUserHomeCameras(null);
                        setRoleCameraAccess(null);
                        clearRoomPageBootstrap();
                        const nextOrder = await loadLocalRoomOrder(activeProfileId);
                        setSavedRoomOrder(Array.isArray(nextOrder) ? nextOrder : []);
                    }
                    homeKeyRef.current = nextHomeKey;
                    profileIdRef.current = activeProfileId;
                    rememberBootProfile({
                        profileId: activeProfileId,
                        url: cfg.url,
                        token: cfg.token,
                        adminUrl: cfg.adminUrl,
                        haUrlLive: cfg.haUrlLive,
                        haUrlLocal: cfg.haUrlLocal,
                        adminUrlLive: cfg.adminUrlLive,
                        adminUrlLocal: cfg.adminUrlLocal,
                    });
                    const snapshot = await loadDashboardSnapshot(activeProfileId, { haUrl: cfg.url });
                    if (snapshot && !haLiveRef.current) {
                        applyDashboardSnapshot(snapshot, dashboardUiSetters);
                        if (Array.isArray(snapshot.registryAreas) && snapshot.registryAreas.length) {
                            setRegistryReady(true);
                        }
                    }
                    if (!homeChanged) {
                        const localOrder = await loadLocalRoomOrder(activeProfileId);
                        if (Array.isArray(localOrder) && localOrder.length) {
                            setSavedRoomOrder(localOrder);
                        }
                    }
                    setConnectionConfig((prev) => {
                        if (homeChanged || !prev?.loaded || prev.token !== cfg.token) return cfg;
                        return {
                            ...cfg,
                            url: prev.url || cfg.url,
                            adminUrl: prev.adminUrl || cfg.adminUrl,
                            haUrlLive: prev.haUrlLive || cfg.haUrlLive,
                            haUrlLocal: prev.haUrlLocal || cfg.haUrlLocal,
                            adminUrlLive: prev.adminUrlLive || cfg.adminUrlLive,
                            adminUrlLocal: prev.adminUrlLocal || cfg.adminUrlLocal,
                            loaded: true,
                        };
                    });
                    return;
                }
            }

            // If we get here, no valid profile found.
            console.log('[Dashboard] No active profile found. Staying disconnected.');
            setConnectionConfig(prev => ({ ...prev, loaded: true }));
        } catch (e) {
            console.log('Error loading connection config:', e);
            // Fallback
            setConnectionConfig(prev => ({ ...prev, loaded: true }));
        } finally {
            loadConnectionInFlightRef.current = false;
            if (loadConnectionPendingRef.current) {
                loadConnectionPendingRef.current = false;
                // Another switch/focus event asked for a reload while we were
                // busy — run once more now so we don't end up serving stale data.
                loadConnectionConfig();
            }
        }
    };

    const handleFrigateCameraPress = useCallback((camera) => {
        setSelectedFrigateCamera(camera);
        setShowFrigateModal(true);
    }, []);

    const handleAccountSwitched = useCallback(async (account) => {
        const nextName = account?.username || account?.name || '';
        const nextId = account?.userId || '';
        const homeChanging = !!(account?.profileId && account.profileId !== profileIdRef.current);
        const roleGen = ++roleFetchGenRef.current;
        setRolesLoading(true);
        router.setParams({
            userName: account?.name || nextName,
            userId: nextId,
            switchKey: String(Date.now()),
        });
        setActiveTab('home');
        setRoomSheetVisible(false);
        setSelectedRoom(null);
        setBackendCameras(null);
        setUserHomeCameras(null);
        setRoleCameraAccess(null);
        if (homeChanging) {
            haLiveRef.current = false;
            setConnectionConfig({ url: '', token: '', adminUrl: '', loaded: false });
        } else {
            const cfg = connectionConfigRef.current;
            if (cfg?.adminUrl && (nextId || nextName)) {
                fetchAppRole({
                    adminUrl: cfg.adminUrl,
                    token: cfg.token,
                    userId: nextId,
                    username: nextName,
                }).then((role) => {
                    if (roleGen !== roleFetchGenRef.current) return;
                    if (role) {
                        setAppRole(role);
                        setAllowedScreens(Array.isArray(role.screens) ? role.screens : ['home', 'settings']);
                    }
                    setRolesLoading(false);
                }).catch(() => {
                    if (roleGen !== roleFetchGenRef.current) return;
                    setRolesLoading(false);
                });
            } else {
                setRolesLoading(false);
            }
        }
        setTimeout(() => {
            loadConnectionConfig();
        }, 0);
    }, [router]);

    const handleAddAccount = useCallback(() => {
        loadHaProfiles()
            .then((list) => { if (list.length) return saveHaProfiles(list); })
            .catch(() => {});
        router.push({ pathname: '/login', params: { mode: 'addAccount' } });
    }, [router]);

    const handleEditHome = useCallback(() => {
        router.push({ pathname: '/login', params: { mode: 'editHome' } });
    }, [router]);

    useFocusEffect(
        useCallback(() => {
            let cancelled = false;
            (async () => {
                try {
                    await ensureAccountsMigrated();
                    const [userJson, activeProfileId] = await Promise.all([
                        SecureStore.getItemAsync('logged_in_user'),
                        SecureStore.getItemAsync('ha_active_profile_id'),
                    ]);
                    if (cancelled || !userJson) return;
                    let user = {};
                    try {
                        user = JSON.parse(userJson);
                    } catch {
                        return;
                    }
                    const nextName = user.name || '';
                    const nextId = user.userId || '';
                    if (nextName !== (userName || '') || nextId !== (userId || '')) {
                        router.setParams({
                            userName: nextName,
                            userId: nextId,
                        });
                    }
                    // Lock / minimize re-fires focus. Same home must not reload
                    // or scenes/locks get wiped by a stale config fetch.
                    if (!activeProfileId || activeProfileId === profileIdRef.current) return;
                    haLiveRef.current = false;
                    setConnectionConfig({ url: '', token: '', adminUrl: '', loaded: false });
                    setTimeout(() => {
                        loadConnectionConfig();
                    }, 0);
                } catch (e) {
                    console.log('[Dashboard] Account focus sync failed:', e);
                }
            })();
            return () => {
                cancelled = true;
            };
        }, [router, userName, userId]),
    );

    useEffect(() => {
        if (!switchKey) return;
        loadConnectionConfig();
    }, [switchKey]);

    // Registry Data
    const [registryDevices, setRegistryDevices] = useState(() => bootValue('registryDevices', []));
    const [registryEntities, setRegistryEntities] = useState(() => bootValue('registryEntities', []));
    const [registryAreas, setRegistryAreas] = useState(() => bootValue('registryAreas', []));
    const [registryFloors, setRegistryFloors] = useState(() => bootValue('registryFloors', []));
    const [selectedFloor, setSelectedFloor] = useState(null);
    const [alertRules, setAlertRules] = useState(() => bootValue('alertRules', []));
    const [lightMappings, setLightMappings] = useState(() => bootValue('lightMappings', []));
    const [mediaMappings, setMediaMappings] = useState(() => bootValue('mediaMappings', []));
    const [allowedQuickScenes, setAllowedQuickScenes] = useState(() => bootValue('allowedQuickScenes', []));
    const [sensorMappings, setSensorMappings] = useState(() => bootValue('sensorMappings', []));
    const [entityVisibility, setEntityVisibility] = useState([]);
    const [coverMappings, setCoverMappings] = useState(() => bootValue('coverMappings', []));
    const [coverWindows, setCoverWindows] = useState(() => bootValue('coverWindows', []));
    const [climateMappings, setClimateMappings] = useState(() => bootValue('climateMappings', []));
    /** `entry_id`s from HA config_entries where domain is music_assistant — ties entities → MA without relying on state attrs */
    const [musicAssistantEntryIds, setMusicAssistantEntryIds] = useState(() => bootValue('musicAssistantEntryIds', []));
    // null = never configured (show all), [] = none selected, [...] = selected ids
    const [selectedLockIds, setSelectedLockIds] = useState(() => {
        const fromConfig = readHomeAccessFromConfig(bootValue('badgeConfig', null)).locks;
        if (fromConfig !== undefined) return fromConfig;
        return bootValue('selectedLockIds', null);
    });
    const [selectedCoverIds, setSelectedCoverIds] = useState(() => {
        const fromConfig = readHomeAccessFromConfig(bootValue('badgeConfig', null)).covers;
        if (fromConfig !== undefined) return fromConfig;
        return bootValue('selectedCoverIds', null);
    });
    const [lockPassageConfigs, setLockPassageConfigs] = useState(() => {
        const fromConfig = readHomeAccessFromConfig(bootValue('badgeConfig', null)).passage;
        if (fromConfig) return fromConfig;
        return bootValue('lockPassageConfigs', {});
    });
    const [cachedHomeRooms, setCachedHomeRooms] = useState(() => bootValue('rooms', []));

    const mappingsAbortRef = useRef(null);

    const fetchMappings = () => {
        const cfg = connectionConfigRef.current;
        if (!cfg?.loaded || !cfg.adminUrl) return;

        // Abort any in-flight mapping requests
        if (mappingsAbortRef.current) mappingsAbortRef.current.abort();
        const controller = new AbortController();
        mappingsAbortRef.current = controller;

    const adminUrl = cfg.adminUrl;
        const haToken = cfg.token;
        const baseUrl = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        const withAuth = (target, opts = {}) => authFetch(target, { ...opts, signal: controller.signal }, haToken);

        // 1. Quick Scenes
        const qsUrl = `${baseUrl}api/quick-scenes?t=${Date.now()}`;
        withAuth(qsUrl)
            .then(res => res.json())
            .then(data => {
                if (Array.isArray(data)) setAllowedQuickScenes(data.map(s => s.entity_id));
            })
            .catch(e => {
                if (e.name !== 'AbortError') logOperationalIssue('Mappings Quick Scenes', e);
            });

        // 2. Lights (+ icon type inference from entity_id)
        fetchEnrichedLightMappings(baseUrl, withAuth, { signal: controller.signal })
            .then(data => {
                if (Array.isArray(data)) setLightMappings(data);
            })
            .catch(e => { if (e.name !== 'AbortError') logOperationalIssue('Mappings Light', e); });

        // 3. Media
        const mediaUrl = `${baseUrl}api/monitored-entities?type=media_player&t=${Date.now()}`;
        withAuth(mediaUrl)
            .then(res => res.json())
            .then(data => {
                if (Array.isArray(data)) setMediaMappings(data);
            })
            .catch(e => { if (e.name !== 'AbortError') logOperationalIssue('Mappings Media', e); });

        // 4. Covers (garage pills on Home)
        const coverUrl = `${baseUrl}api/covers?t=${Date.now()}`;
        withAuth(coverUrl)
            .then(res => res.json())
            .then(data => {
                if (data.success && Array.isArray(data.covers)) setCoverMappings(data.covers);
            })
            .catch(e => { if (e.name !== 'AbortError') logOperationalIssue('Mappings Cover', e); });

        // 6. Climate damper mappings
        const climateUrl = `${baseUrl}api/climate-mappings?t=${Date.now()}`;
        withAuth(climateUrl)
            .then(res => res.json())
            .then(data => {
                if (data.success && Array.isArray(data.climates)) setClimateMappings(data.climates);
            })
            .catch(e => { if (e.name !== 'AbortError') logOperationalIssue('Mappings Climate', e); });

        // 6. Home Access — selected locks + covers
        const haUrl2 = `${baseUrl}api/home-access?t=${Date.now()}`;
        withAuth(haUrl2)
            .then(res => { if (!res.ok) throw new Error(`home-access ${res.status}`); return res.json(); })
            .then(data => {
                if (data.success) {
                    setSelectedLockIds(data.locks);
                    setSelectedCoverIds(data.covers);
                }
            })
            .catch(e => {
                if (e.name !== 'AbortError') logOperationalIssue('Mappings HomeAccess', e);
            });

        // 7. Lock passage configs
        const lockPassageUrl = `${baseUrl}api/lock-passage?t=${Date.now()}`;
        withAuth(lockPassageUrl)
            .then(res => { if (!res.ok) return {}; return res.json(); })
            .then(data => {
                if (data.configs) {
                    setLockPassageConfigs(data.configs);
                    // Build sensor → lock map for socket handler
                    const sensorMap = {};
                    Object.entries(data.configs).forEach(([lockId, pc]) => {
                        if (pc.sensor_entity_id) sensorMap[pc.sensor_entity_id] = lockId;
                    });
                    lockSensorMapRef.current = sensorMap;
                }
            })
            .catch(() => {});
    };

    // ... (rest of useEffects)

    const quickScenesData = useMemo(() => {
        if (!allowedQuickScenes || allowedQuickScenes.length === 0) return [];

        return allowedQuickScenes
            .slice(0, 4)
            .map(id => entities.find(e => e.entity_id === id))
            .filter(e => e) // Filter out undefined if entity not found in HA
            .map(e => ({
                id: e.entity_id,
                label: e.attributes?.friendly_name || e.entity_id,
            }));
    }, [entitiesForHomeStats, allowedQuickScenes]);

    useEffect(() => {
        fetchMappings();
        // Also re-run when the HA token or user changes: two accounts can share
        // the same admin/home URL, so adminUrl alone does not change on switch.
    }, [connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token, userId]);

    // Initial Load Logic
    useEffect(() => {
        if (!connectionConfig.loaded) return;

        const { url: haUrl, token: haToken } = connectionConfig;
    const adminUrl = connectionConfig.adminUrl;
        const adminAuthHeaders = {
            'Authorization': `Bearer ${haToken}`,
            'Content-Type': 'application/json',
        };

        // ... (Admin Config Fetch remains) ...
        const configAbort = new AbortController();
        const configTimer = setTimeout(() => configAbort.abort(), 12000);
        const connectGen = ++haConnectGenRef.current;

        void probeDashboard(
            connectionConfig.adminUrlLive || adminUrl,
            connectionConfig.adminUrlLocal,
        ).then((boot) => {
            if (configAbort.signal.aborted || !boot) return;
            setConnectionConfig((prev) => {
                const next = applyBootstrapHaToConfig(prev, boot);
                if (next !== prev && service.current?.setFallbackUrl && next.haUrlLocal) {
                    service.current.setFallbackUrl(next.haUrlLocal);
                }
                return next;
            });
            mergeActiveProfileUrls({
                haUrlLive: boot.haUrlLive,
                haUrlLocal: boot.haUrlLocal,
                haToken: boot.haToken,
                haUrl: boot.haUrlLive || boot.haUrlLocal,
            });
        }).catch(() => {});

        if (adminUrl) {
            // Append /api/config if not present (assuming env var is base URL)
            const configUrl = (adminUrl.endsWith('/') ? `${adminUrl}api/config` : `${adminUrl}/api/config`) + `?t=${Date.now()}`;
            authFetch(configUrl, { method: 'GET', headers: { ...adminAuthHeaders, 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }, signal: configAbort.signal }, haToken)
                .then(res => res.json())
                .then(data => {
                    setBadgeConfig((prev) => mergeIncomingBadgeConfig(prev, data));
                    setCoverHideEndMotion(data?.cover_hide_end_motion);
                    locksArmedRef.current = !!data?.locks_armed;
                    const homeAccess = readHomeAccessFromConfig(data);
                    if (homeAccess.locks !== undefined) setSelectedLockIds(homeAccess.locks);
                    if (homeAccess.covers !== undefined) setSelectedCoverIds(homeAccess.covers);
                    if (homeAccess.passage) {
                        setLockPassageConfigs(homeAccess.passage);
                        const sensorMap = {};
                        Object.entries(homeAccess.passage).forEach(([lockId, pc]) => {
                            if (pc?.sensor_entity_id) sensorMap[pc.sensor_entity_id] = lockId;
                        });
                        lockSensorMapRef.current = sensorMap;
                    }
                    const backendOrder = parentIdsFromConfig(mergeIncomingBadgeConfig(null, data));
                    if (backendOrder.length && !roomOrderSavingRef.current) {
                        setSavedRoomOrder((prev) => (sameRoomOrder(prev, backendOrder) ? prev : backendOrder));
                        saveLocalRoomOrder(profileIdRef.current, backendOrder);
                    }
                    setAdminStatus(ADMIN_STATUS.OK);
                })
                .catch(err => {
                    const localAdmin = connectionConfig.adminUrlLocal;
                    if (localAdmin && localAdmin !== adminUrl) {
                        setConnectionConfig((prev) => (
                            prev.adminUrl === localAdmin
                                ? prev
                                : { ...prev, adminUrl: localAdmin }
                        ));
                        return;
                    }
                    if (err.name === 'AbortError') return;
                    logOperationalIssue('Config', err);
                    setAdminStatus(ADMIN_STATUS.ERROR);
                });

            // Fetch Alert Rules
            const alertUrl = (adminUrl.endsWith('/') ? `${adminUrl}api/alerts` : `${adminUrl}/api/alerts`) + `?t=${Date.now()}`;
            authFetch(alertUrl, { signal: configAbort.signal, headers: adminAuthHeaders }, haToken)
                .then(res => res.json())
                .then(data => {
                    if (data.success) {
                        setAlertRules(data.rules);
                        alertRulesRef.current = data.rules; // keep ref in sync for socket closure
                    }
                })
                .catch(e => { if (e.name !== 'AbortError') console.log("Alert Rules Error", e); });

            fetchLockStates(adminUrl, haToken, configAbort.signal)
                .then((locks) => {
                    if (!locks.length || haLiveRef.current) return;
                    setEntities((prev) => mergeEntitySlice(prev, locks));
                })
                .catch((e) => {
                    if (e?.name !== 'AbortError') console.log('[Dashboard] Lock states skipped:', e?.message || e);
                });

            // Fetch Room Tracking Lookup
            const roomTrackingUrl = (adminUrl.endsWith('/') ? `${adminUrl}api/room-tracking/lookup` : `${adminUrl}/api/room-tracking/lookup`);
            authFetch(roomTrackingUrl, { signal: configAbort.signal, headers: adminAuthHeaders }, haToken)
                .then(res => res.json())
                .then(data => {
                    if (data.success) {
                        console.log('[Room Tracking] Loaded lookup map:', data.lookup);
                        setRoomTrackingLookup(data.lookup);
                    }
                })
                .catch(e => { if (e.name !== 'AbortError') console.log("[Room Tracking] Error loading lookup:", e); });

            fetchBackendHaSnapshot(adminUrl, haToken)
                .then((snapshot) => {
                    const applied = applyBackendHaSnapshot(snapshot, {
                        haLiveRef,
                        setEntities,
                        setRegistryAreas,
                        setRegistryFloors,
                        setRegistryEntities,
                    });
                    if (applied && snapshot?.registryEntities?.length) setRegistryReady(true);
                })
                .catch((e) => {
                    if (e?.name !== 'AbortError') console.log('[Dashboard] Backend HA cache skipped:', e?.message || e);
                });

            // Fetch Cover Mappings
            const coverUrl = (adminUrl.endsWith('/') ? `${adminUrl}api/covers` : `${adminUrl}/api/covers`);
            authFetch(coverUrl, { signal: configAbort.signal, headers: adminAuthHeaders }, haToken)
                .then(res => res.json())
                .then(data => {
                    if (data.success) {
                        console.log(`[Covers] Loaded ${data.covers.length} mappings`);
                        setCoverMappings(data.covers);
                        setCoverWindows(data.windows || []);
                    }
                })
                .catch(e => { if (e.name !== 'AbortError') console.log("Cover Mappings Error", e); });

        }

        // 2. Connect to Home Assistant
        if (haUrl && haToken) {
            const cachedCount = peekDashboardSnapshot()?.entities?.length
                || (Array.isArray(entities) ? entities.length : 0);
            if (!cachedCount) setHaStatus(HA_STATUS.LOADING);
            service.current = new HAService(connectionConfig.haUrlLive || haUrl, haToken, {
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
                    const loadLiveStates = service.current.getStates()
                        .then((states) => {
                            if (connectGen !== haConnectGenRef.current) return;
                            if (!Array.isArray(states) || !states.length) return;
                            haLiveRef.current = true;
                            setEntities(states);
                            saveDashboardSnapshot(profileIdRef.current, { entities: states });
                        })
                        .catch((e) => console.log('[Dashboard] getStates error:', e.message));

                    const loadRegistries = () => Promise.all([
                        service.current.getConfig().catch(() => null),
                        service.current.getDeviceRegistry().catch(() => []),
                        service.current.getEntityRegistry().catch(() => []),
                        service.current.getAreaRegistry().catch(() => []),
                        service.current.getFloorRegistry().catch(() => []),
                        service.current.getConfigEntries().catch(() => []),
                    ]).then(([config, devices, regs, areas, floors, configEntries]) => {
                        if (connectGen !== haConnectGenRef.current) return;
                        if (config?.location_name) setCityName(config.location_name);
                        if (Array.isArray(devices) && devices.length) setRegistryDevices(devices);
                        if (Array.isArray(regs) && regs.length) {
                            setRegistryEntities((prev) => mergeRegistryAreaStamps(prev, regs));
                        }
                        if (Array.isArray(areas) && areas.length) setRegistryAreas(areas);
                        if (floors && floors.length > 0) {
                            const sorted = [...floors].sort((a, b) => (a.level || 0) - (b.level || 0));
                            setRegistryFloors(sorted);
                            setSelectedFloor(sorted[0].floor_id);
                        } else {
                            setRegistryFloors(floors || []);
                        }
                        const maIds = (Array.isArray(configEntries) ? configEntries : [])
                            .filter(e => e?.domain === 'music_assistant' && e?.entry_id)
                            .map(e => e.entry_id);
                        setMusicAssistantEntryIds(maIds);
                        saveDashboardSnapshot(profileIdRef.current, {
                            cityName: config?.location_name || 'Home',
                            registryDevices: devices || [],
                            registryEntities: regs || [],
                            registryAreas: areas || [],
                            registryFloors: floors || [],
                            musicAssistantEntryIds: maIds,
                            badgeConfig,
                            allowedQuickScenes,
                            selectedLockIds,
                            selectedCoverIds,
                            lockPassageConfigs,
                            lightMappings,
                            mediaMappings,
                            sensorMappings,
                            coverMappings,
                            coverWindows,
                            climateMappings,
                            frigateCameras,
                            roomTrackingLookup,
                            alertRules,
                        });
                        setRegistryReady(true);
                    }).catch((e) => {
                        console.log('[Dashboard] Registry load error:', e.message);
                        setRegistryReady(true);
                    });

                    loadLiveStates.finally(() => {
                        if (connectGen !== haConnectGenRef.current) return;
                        loadRegistries();
                    });

                } else if (data.type === 'states') {
                    if (connectGen !== haConnectGenRef.current) return;
                    if (!Array.isArray(data.states) || !data.states.length) return;
                    haLiveRef.current = true;
                    setEntities(data.states);
                    saveDashboardSnapshot(profileIdRef.current, { entities: data.states });
                } else if (data.type === 'auth_failed') {
                    setHaStatus(HA_STATUS.AUTH_FAILED);
                } else if (data.type === 'disconnected') {
                    setHaStatus(HA_STATUS.DISCONNECTED);
                } else if (data.type === 'state_changed' && data.event && data.event.data) {
                    const newState = data.event.data.new_state;
                    const oldState = data.event.data.old_state;
                    if (!newState) return; // Ignore deletions or null states

                    const entityId = newState.entity_id;
                    const eventData = data.event.data;

                    // iPhone applies each change immediately. Android groups a
                    // burst into one redraw, and slows that further while a
                    // room screen is open on top of home.
                    if (Platform.OS !== 'android') {
                        setEntities(prev => {
                            const index = prev.findIndex(e => e.entity_id === entityId);
                            if (index !== -1) {
                                const next = [...prev];
                                next[index] = applyHaStateChangedEvent(prev[index], eventData);
                                return next;
                            }
                            return [...prev, newState];
                        });
                        return;
                    }
                    pushHaEvent(pendingEntityEventsRef.current, eventData);
                    // A room is open on top. Keep the events, but do not rebuild
                    // the home screen until the user comes back to it.
                    if (!dashboardFocusedRef.current) return;
                    if (entityFlushRef.current) return;
                    const delay = dashboardFocusedRef.current
                        ? androidFlushDelayRef.current
                        : androidUnfocusedDelayRef.current;
                    entityFlushRef.current = setTimeout(() => {
                        flushEntityBatchRef.current();
                    }, delay);
                }
            });
        } else {
            // No HA connection available - user needs to log out and reconfigure
            console.log('[Dashboard] No HA URL/Token - redirecting to login');
            setHaStatus(HA_STATUS.NOT_CONFIGURED);
            Alert.alert(
                'Connection Required',
                'Your Home Assistant connection is not configured. Please log in again.',
                [
                    {
                        text: 'Go to Login',
                        onPress: async () => {
                            await SecureStore.deleteItemAsync('is_logged_in');
                            await SecureStore.deleteItemAsync('logged_in_user');
                            router.replace('/login');
                        }
                    }
                ]
            );
        }

        // 3. Connect to Frigate (proxied through admin backend)
    frigateService.current = new FrigateService('', null, null, connectionConfig.adminUrl, haToken, haUrl);
        if (connectionConfig.url) {
            frigateService.current.haUrl = String(connectionConfig.url).replace(/\/$/, '');
        }

        frigateService.current.getConfig().catch(() => {}).finally(() => {
            if (!adminUrl) setFrigateConfigResolved(true);
        });

        return () => {
            clearTimeout(configTimer);
            configAbort.abort();
            if (entityFlushRef.current) {
                clearTimeout(entityFlushRef.current);
                entityFlushRef.current = null;
            }
            pendingEntityEventsRef.current = new Map();
            haConnectGenRef.current += 1;
            if (service.current) {
                if (service.current.disconnect) {
                    service.current.disconnect();
                } else {
                    service.current.socket?.close();
                }
            }
        };
    }, [connectionConfig.loaded, connectionConfig.token, connectionConfig.haUrlLive]);

    const weather = useMemo(() => entities.find(e => e.entity_id.startsWith('weather.')), [entities]);

    const { users: activeUsers, loading: activeUsersLoading, error: activeUsersError, refetch: refetchActiveUsers } =
        useActiveUsers(connectionConfig.adminUrl, connectionConfig.token);

    // Humidity: from weather entity attributes, or from a dedicated humidity sensor
    const humidity = useMemo(() => {
        const fromWeather = weather?.attributes?.humidity;
        if (fromWeather != null) return Math.round(fromWeather);
        const sensor = entities.find(e =>
            e.entity_id.includes('humidity') && e.entity_id.startsWith('sensor.')
        );
        return sensor ? Math.round(parseFloat(sensor.state)) : null;
    }, [weather, entities]);

    // Indoor temperature: look for a sensor tagged as indoor/room temperature
    const indoorTemp = useMemo(() => {
        const sensor = entities.find(e =>
            e.entity_id.startsWith('sensor.') &&
            (e.entity_id.includes('indoor') || e.entity_id.includes('room')) &&
            (e.entity_id.includes('temperature') || e.entity_id.includes('temp'))
        );
        if (sensor) return Math.round(parseFloat(sensor.state));
        // Fallback: first climate entity's current_temperature
        const climate = entities.find(e => e.entity_id.startsWith('climate.') && e.attributes?.current_temperature);
        return climate ? Math.round(climate.attributes.current_temperature) : null;
    }, [entities]);

    // ── Security Alert: open locks / garage-shutter covers while armed ──────
    // Resolves the room name for an entity using registryEntities + registryDevices + registryAreas
    const resolveRoomName = useCallback((entityId) => {
        const re = registryEntities.find(r => r.entity_id === entityId);
        const areaId = re?.area_id
            || (re?.device_id ? registryDevices.find(d => d.id === re.device_id)?.area_id : null);
        return registryAreas.find(a => a.area_id === areaId)?.name ?? null;
    }, [registryEntities, registryDevices, registryAreas]);

    const securityAlertItems = useMemo(() => {
        const alarm = entities.find(e => e.entity_id.startsWith('alarm_control_panel.'));
        if (!alarm || alarm.state === 'disarmed') return [];

        const items = [];

        // Open locks
        entities
            .filter(e => e.entity_id.startsWith('lock.') && e.state === 'unlocked')
            .forEach(e => {
                items.push({
                    type: 'lock',
                    name: e.attributes?.friendly_name || e.entity_id.replace('lock.', '').replace(/_/g, ' '),
                    room: resolveRoomName(e.entity_id),
                });
            });

        // Open garage doors / shutters
        entities
            .filter(e => {
                if (!e.entity_id.startsWith('cover.')) return false;
                const dc = e.attributes?.device_class;
                if (dc !== 'garage' && dc !== 'shutter') return false;
                const backward = coverMappings.some((m) => m.entity_id === e.entity_id && m.coverDirection === 'backward');
                const pos = e.attributes?.current_position;
                if (backward && e.state === 'closed') return true;
                if (!backward && e.state === 'closed') return false;
                if (pos !== undefined && pos !== null && pos !== '') {
                    const ui = backward ? 100 - Number(pos) : Number(pos);
                    return ui >= 5;
                }
                return backward ? e.state === 'closing' : e.state === 'open' || e.state === 'opening';
            })
            .forEach(e => {
                items.push({
                    type: 'cover',
                    name: e.attributes?.friendly_name || e.entity_id.replace('cover.', '').replace(/_/g, ' '),
                    room: resolveRoomName(e.entity_id),
                });
            });

        return items;
    }, [entities, resolveRoomName, coverMappings]);

    const [securityAlertDismissed, setSecurityAlertDismissed] = useState(false);
    const [securityAlertVisible, setSecurityAlertVisible] = useState(false);
    const prevAlarmStateRef = useRef(null);

    useEffect(() => {
        const alarm = entities.find(e => e.entity_id.startsWith('alarm_control_panel.'));
        const currentState = alarm?.state ?? null;

        // Reset dismissed flag when alarm transitions to a new armed state
        if (currentState && currentState !== 'disarmed' && currentState !== prevAlarmStateRef.current) {
            setSecurityAlertDismissed(false);
        }
        prevAlarmStateRef.current = currentState;

        if (securityAlertItems.length > 0 && !securityAlertDismissed) {
            setSecurityAlertVisible(true);
        } else {
            setSecurityAlertVisible(false);
        }
    }, [securityAlertItems, securityAlertDismissed, entities]);

    const alarmState = useMemo(() =>
        entities.find(e => e.entity_id.startsWith('alarm_control_panel.'))?.state ?? null,
    [entities]);

    const [locksModalVisible, setLocksModalVisible] = useState(false);
    const [devicesToggleVisible, setDevicesToggleVisible] = useState(false);
    const [devicesToggleKind, setDevicesToggleKind] = useState('lights'); // 'lights' | 'ac'

    // Room Sheet State
    const [roomSheetVisible, setRoomSheetVisible] = useState(false);
    const [selectedRoom, setSelectedRoom] = useState(null);

    // ── Notifications ───────────────────────────────────────────────────────
    const [showNotifications, setShowNotifications] = useState(false);
    const {
        notifications,
        unreadCount:   notifUnread,
        addNotification,
        markAllRead,
        clearAll:      clearAllNotifications,
        refresh:       refreshNotifications,
    } = useNotifications(connectionConfig.adminUrl, connectionConfig.token, {
        enabled: !!(connectionConfig.loaded && connectionConfig.adminUrl && connectionConfig.token),
    });
    const [showButlerCall, setShowButlerCall] = useState(false);
    // Alert modal shown when user taps a push notification
    const [alertNotif, setAlertNotif] = useState(null); // { title, body, category, timestamp }

    // Read the pending notification from context (_layout.jsx captures it via
    // both getLastNotificationResponseAsync [cold start] and the tap listener
    // [background/foreground]). Context is always populated before this screen
    // mounts, so there is no race condition.
    const { pendingNotif, clearNotif } = useContext(NotifContext);
    const handledNotifRef = useRef(false);

    useEffect(() => {
        if (!pendingNotif || handledNotifRef.current) return;
        handledNotifRef.current = true;
        // Intercom disabled for now.
        // if (pendingNotif.type === 'intercom' || pendingNotif.data?.type === 'intercom') {
        //     if (pendingNotif.data?.event === 'answered') {
        //         const who = pendingNotif.data.answeredByName || pendingNotif.body || 'Someone';
        //         setAlertNotif({
        //             title: pendingNotif.title || 'Main Door',
        //             body: who.includes('picked') ? who : `${who} picked up the call`,
        //             category: 'intercom',
        //             timestamp: pendingNotif.timestamp,
        //         });
        //     }
        //     clearNotif();
        //     return;
        // }
        if (pendingNotif.type === 'intercom' || pendingNotif.data?.type === 'intercom') {
            clearNotif();
            return;
        }
        setAlertNotif(pendingNotif);
        clearNotif();
    }, [pendingNotif, clearNotif]);

    // All entity_ids present in MonitoredEntity table (regardless of ignored flag)
    const monitoredEntitiesRef = useRef(new Set());
    // Entity_ids where ignored=1 (user has muted them)
    const ignoredEntitiesRef = useRef(new Set());

    const sensorsRequestedForRef = useRef('');
    const ensureSensorMappings = useCallback(() => {
        const adminUrl = connectionConfig.adminUrl;
        const haToken = connectionConfig.token;
        const requestKey = `${adminUrl || ''}::${haToken || ''}`;
        if (!adminUrl || !haToken || sensorsRequestedForRef.current === requestKey) return;
        sensorsRequestedForRef.current = requestKey;
        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        authFetch(`${base}api/sensors`, {
            headers: { Accept: 'application/json' },
        }, haToken)
            .then((res) => res.json())
            .then((data) => {
                if (data.success && Array.isArray(data.sensors)) setSensorMappings(data.sensors);
            })
            .catch(() => { sensorsRequestedForRef.current = ''; });
    }, [connectionConfig.adminUrl, connectionConfig.token]);

    useEffect(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) return undefined;
        const adminUrl = connectionConfig.adminUrl;
        const haToken = connectionConfig.token;
        const headers = {
            Authorization: `Bearer ${haToken}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
        };
        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        let cancelled = false;
        const timer = setTimeout(() => {
            if (cancelled) return;
            ensureSensorMappings();
            authFetch(`${base}api/entities`, { headers }, haToken)
                .then((res) => res.json())
                .then((data) => {
                    if (cancelled || !data.success || !Array.isArray(data.entities)) return;
                    monitoredEntitiesRef.current = new Set(data.entities.map((e) => e.entity_id));
                    ignoredEntitiesRef.current = new Set(
                        data.entities.filter((e) => e.ignored).map((e) => e.entity_id),
                    );
                    setEntityVisibility(explicitVisibilityRows(data.entities));
                })
                .catch(() => {});
        }, 4000);
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token, ensureSensorMappings]);
    // Mirror of alertRules in a ref so the socket closure always reads the latest
    const alertRulesRef = useRef([]);
    // Dedup map: `${entity_id}:${state}` → timestamp — suppresses duplicate events
    // within 10 seconds (HA sometimes fires the same event twice in rapid succession)
    const recentNotifsRef = useRef(new Map());
    // Tracks whether lock-alert arm mode is on — kept as a ref so the HA socket
    // callback closure always reads the latest value without needing re-registration.
    const locksArmedRef = useRef(false);
    // Map of sensor_entity_id → lock_entity_id for fast lookup in socket handler
    const lockSensorMapRef = useRef({}); // { "binary_sensor.front_door": "lock.front_door" }

    // Re-fetch /api/entities and update both refs immediately.
    // Called after the user saves changes in MonitoredEntitiesModal so the
    // notification filter is live without needing an app restart.
    const refreshEntityRefs = useCallback(() => {
        const adminUrl = connectionConfig.adminUrl;
        const haToken  = connectionConfig.token;
        if (!adminUrl || !haToken) return;
        const url     = (adminUrl.endsWith('/') ? `${adminUrl}api/entities` : `${adminUrl}/api/entities`);
        const headers = { 'Authorization': `Bearer ${haToken}`, 'Content-Type': 'application/json' };
        authFetch(url, { headers }, haToken)
            .then(res => res.json())
            .then(data => {
                if (data.success && Array.isArray(data.entities)) {
                    monitoredEntitiesRef.current = new Set(data.entities.map(e => e.entity_id));
                    ignoredEntitiesRef.current   = new Set(data.entities.filter(e => e.ignored).map(e => e.entity_id));
                    setEntityVisibility(explicitVisibilityRows(data.entities));
                    console.log(`[Notifications] Refs refreshed — Monitored: ${monitoredEntitiesRef.current.size}, Ignored: ${ignoredEntitiesRef.current.size}`);
                }
            })
            .catch(e => console.warn('[Notifications] refreshEntityRefs error:', e));
    }, [connectionConfig.adminUrl, connectionConfig.token]);

    // Derived Logic for Badges — same room scope as room cards (selected parents only)
    const dashboardParentAreaIds = useMemo(() => {
        const selected = filterRoomsForRole(
            getSelectedAreasForDashboard(registryAreas, badgeConfig),
            appRole,
            badgeConfig,
        );
        const parents = filterParentRoomsForDashboard(selected, registryAreas, badgeConfig);
        return new Set(parents.map((p) => p.area_id).filter(Boolean));
    }, [registryAreas, badgeConfig, appRole]);

    const dashboardEntityIds = useMemo(
        () => getEntityIdsForAreaIds(dashboardParentAreaIds, registryDevices, registryEntities),
        [dashboardParentAreaIds, registryDevices, registryEntities],
    );

    const handleBadgePress = useCallback((type) => {
        if (type === 'locks') {
            setLocksModalVisible(true);
        } else if (type === 'lights' || type === 'ac') {
            setDevicesToggleKind(type);
            setDevicesToggleVisible(true);
        }
    }, []);

    // Save locks_armed to backend config + update local state + ref
    const handleLockArmToggle = useCallback(async (newArmed) => {
        setBadgeConfig((prev) => ({ ...(prev || {}), locks_armed: newArmed }));
        locksArmedRef.current = newArmed;
        const adminUrl = connectionConfig.adminUrl;
        if (!adminUrl) return;
        const configUrl = adminUrl.endsWith('/') ? `${adminUrl}api/config` : `${adminUrl}/api/config`;
        try {
            await fetch(configUrl, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${connectionConfig.token}` },
                body: JSON.stringify({
                    locks_armed: newArmed,
                    armed_by: String(userName || '').trim(),
                }),
            });
        } catch (e) {
            console.warn('[LockArm] Failed to save to backend:', e.message);
        }
    }, [connectionConfig, userName]);

    // Fast entity map for sensor overlays on camera cards
    const haEntityMap = useMemo(() => buildEntityMap(entities), [entities]);

    // ── Notification generation from HA state_changed events ────────────────
    // All notifications are fired directly in the socket subscriber (real-time,
    // with old→new state). No useEffect watchers needed — they would duplicate.
    const pushNotification = useCallback((title, body, category) => {
        // Dedup: suppress if same title+body already fired within 10 seconds
        const dedupKey = `${title}::${body}`;
        const now = Date.now();
        const last = recentNotifsRef.current.get(dedupKey);
        if (last && (now - last) < 10_000) return; // duplicate — skip
        recentNotifsRef.current.set(dedupKey, now);
        // Prune stale entries to prevent memory leak
        if (recentNotifsRef.current.size > 50) {
            for (const [k, t] of recentNotifsRef.current) {
                if (now - t > 10_000) recentNotifsRef.current.delete(k);
            }
        }

        // Add to in-memory store (survives background, cleared on full kill)
        addNotification(title, body, category);

        // NOTE: Do NOT call Notifications.scheduleNotificationAsync here.
        // The backend (ha-notifier.js) already sends a push notification via
        // Expo Push API for every HA state_changed event. Scheduling a local
        // OS notification here as well causes every alert to appear TWICE on
        // the device — once from the server push and once from this local call.
    }, [addNotification]);

    const ignoreAlert = useCallback(async (entityId, span) => {
        const adminUrl = connectionConfig.adminUrl;
        if (!adminUrl || !entityId) return false;
        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        try {
            const res = await fetch(`${base}api/monitor`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${connectionConfig.token}`,
                },
                body: JSON.stringify({ entity_id: entityId, ignoreFor: span }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) throw new Error(data.error || 'Could not update');
            const words = { day: 'a day', week: 'a week', month: 'a month' };
            Alert.alert('Quiet', `No more alerts from this for ${words[span] || 'a while'}.`);
            return true;
        } catch (e) {
            Alert.alert('Could not update', e?.message || 'Try again.');
            return false;
        }
    }, [connectionConfig.adminUrl, connectionConfig.token]);

    const handleVoiceAssistantPress = useCallback(async () => {
        const gate = canOpenButlerCall();
        if (!gate.ok) {
            Alert.alert('Voice not available', gate.error ?? 'Butler voice is not supported.');
            return;
        }
        const micOk = await requestButlerMicPermission();
        if (!micOk) {
            Alert.alert('Microphone needed', 'Allow microphone access to talk to Butler.');
            return;
        }
        setShowButlerCall(true);
        runButlerBackgroundSetup({
            haUrl: connectionConfig.url,
            haToken: connectionConfig.token,
        });
    }, [connectionConfig.url, connectionConfig.token]);

    const handleButlerCallClose = useCallback(() => {
        setShowButlerCall(false);
    }, []);

    const handleButlerSwitchToChat = useCallback(() => {
        setShowButlerCall(false);
        setAiTabVisited(true);
        setActiveTab('ai');
    }, []);

    const handleBellPress = useCallback(() => {
        setShowNotifications(true);
        markAllRead();
    }, [markAllRead]);

    const handleClearNotifications = useCallback(() => {
        clearAllNotifications();
    }, [clearAllNotifications]);

    // Default floor selection
    useEffect(() => {
        if (!currentFloor) {
            setCurrentFloor('home');
        }
    }, []);

    // ── Cold-start tap handled eagerly above (alertReadRef) ───────────────────

    // -------------------------------------------------------------------------
    // -------------------------------------------------------------------------
    // Auto-Room Presentation (User Tracker -> Espresense Match)
    // Optimized: cache tracker entity_id, derive state cheaply, only react to
    // tracker state changes instead of every entity update.
    // -------------------------------------------------------------------------
    const lastActiveRoomRef = useRef(null);
    const lastTrackerStateRef = useRef(null);
    const appState = useRef(AppState.currentState);
    const trackerEntityIdRef = useRef(null);

    // Find tracker entity_id once (stable — doesn't change after initial discovery)
    const trackerEntityId = useMemo(() => {
        if (!userName || entities.length === 0) return trackerEntityIdRef.current;
        // Return cached value if already found
        if (trackerEntityIdRef.current) return trackerEntityIdRef.current;

        const safeUserName = userName.toLowerCase().replace(/ /g, '_');
        let tracker = entities.find(e =>
            e.entity_id.includes(safeUserName) &&
            e.entity_id.includes('room') &&
            !e.entity_id.includes('geocoded')
        );
        if (!tracker) {
            tracker = entities.find(e =>
                e.entity_id.includes(safeUserName) &&
                e.entity_id.includes('location') &&
                !e.entity_id.includes('geocoded')
            );
        }
        if (tracker) trackerEntityIdRef.current = tracker.entity_id;
        return trackerEntityIdRef.current;
    }, [userName, entities.length > 0]);

    // Derive tracker state cheaply — single direct lookup instead of two .includes() scans
    const trackerState = useMemo(() => {
        if (!trackerEntityId) return null;
        const entity = entities.find(e => e.entity_id === trackerEntityId);
        return entity?.state?.toLowerCase() || null;
    }, [entities, trackerEntityId]);

    // Presence navigation logic — only runs when trackerState actually changes
    const navigateToPresenceRoom = useCallback((isResume = false) => {
        if (!roomsWithCounts.length || !userName) return;
        const shouldRun = autoRoomVisit && autoRoomResume;
        if (!shouldRun) return;
        if (!trackerState) return;

        if (!isResume && lastTrackerStateRef.current === trackerState) return;
        lastTrackerStateRef.current = trackerState;

        // Ignore generic states
        if (['home', 'not_home', 'unknown', 'unavailable', 'away', 'none'].includes(trackerState)) {
            if (lastActiveRoomRef.current) lastActiveRoomRef.current = null;
            return;
        }

        const mappedAreaId = roomTrackingLookup[trackerState];
        let foundRoom = mappedAreaId ? roomsWithCounts.find(r => r.area_id === mappedAreaId) : null;

        if (foundRoom) {
            if (lastActiveRoomRef.current !== foundRoom.area_id) {
                if (roomSheetVisible && !isResume) {
                    // Sheet already visible, skip
                } else {
                    console.log(`[Auto-Room] Opening room: ${foundRoom.name}`);
                    lastActiveRoomRef.current = foundRoom.area_id;
                    setSelectedRoom(foundRoom);
                    setRoomSheetVisible(true);
                    Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
                }
            }
        } else {
            if (lastActiveRoomRef.current !== null) lastActiveRoomRef.current = null;
        }
    }, [trackerState, roomsWithCounts, userName, autoRoomVisit, autoRoomResume, roomTrackingLookup, roomSheetVisible]);

    // Run check only when tracker state changes (not every entity update)
    useEffect(() => {
        navigateToPresenceRoom(false);
    }, [trackerState, navigateToPresenceRoom]);

    // App resume listener — set up ONCE, uses refs for latest values
    const navigateToPresenceRoomRef = useRef(navigateToPresenceRoom);
    navigateToPresenceRoomRef.current = navigateToPresenceRoom;
    const refreshNotificationsRef = useRef(refreshNotifications);
    refreshNotificationsRef.current = refreshNotifications;

    const lastRoomsRef = useRef([]);
    snapshotRef.current = {
        entities,
        cityName,
        registryDevices,
        registryEntities,
        registryAreas,
        registryFloors,
        badgeConfig,
        allowedQuickScenes,
        selectedLockIds,
        selectedCoverIds,
        lockPassageConfigs,
        lightMappings,
        mediaMappings,
        sensorMappings,
        coverMappings,
        coverWindows,
        climateMappings,
        frigateCameras,
        roomTrackingLookup,
        musicAssistantEntryIds,
        alertRules,
        haHttpUrl,
    };

    useEffect(() => {
        if (!haLiveRef.current || !profileIdRef.current) return undefined;
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => {
            saveDashboardSnapshot(profileIdRef.current, snapshotRef.current);
        }, 2500);
        return () => {
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        };
    }, [
        entities,
        cityName,
        registryDevices,
        registryEntities,
        registryAreas,
        registryFloors,
        badgeConfig,
        allowedQuickScenes,
        selectedLockIds,
        selectedCoverIds,
        lockPassageConfigs,
        lightMappings,
        mediaMappings,
        sensorMappings,
        coverMappings,
        coverWindows,
        climateMappings,
        frigateCameras,
        roomTrackingLookup,
        musicAssistantEntryIds,
        alertRules,
    ]);

    useEffect(() => {
        const subscription = AppState.addEventListener('change', nextAppState => {
            if (nextAppState.match(/inactive|background/)) {
                if (haLiveRef.current) {
                    saveDashboardSnapshot(profileIdRef.current, snapshotRef.current);
                }
            }
            if (
                appState.current === 'background' &&
                nextAppState === 'active'
            ) {
                lastActiveRoomRef.current = null;
                navigateToPresenceRoomRef.current(true);
                refreshAppRoleRef.current?.();
            }
            appState.current = nextAppState;
            updateAppState(nextAppState === 'active' ? 'foreground' : 'background');
        });

        return () => { subscription.remove(); };
    }, []); // Empty deps — listener set up once, reads latest via refs

    // Heartbeat for user session tracking
    useEffect(() => {
        if (connectionConfig.loaded && connectionConfig.adminUrl && userId) {
            startHeartbeat(connectionConfig.adminUrl, userId, userName);
        }
        return () => stopHeartbeat();
    }, [connectionConfig.loaded, connectionConfig.adminUrl, userId, userName]);

    const refreshAppRole = useCallback(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) return;
        if (!hasAppUserIdentity(userId, userName)) {
            setRolesLoading(true);
            return;
        }
        const roleGen = ++roleFetchGenRef.current;
        setRolesLoading(true);
        fetchAppRole({
            adminUrl: connectionConfig.adminUrl,
            token: connectionConfig.token,
            userId,
            username: userName,
        }).then((role) => {
            if (roleGen !== roleFetchGenRef.current) return;
            if (role) {
                setAppRole(role);
                setAllowedScreens(Array.isArray(role.screens) ? role.screens : ['home', 'settings']);
            }
        }).finally(() => {
            if (roleGen !== roleFetchGenRef.current) return;
            setRolesLoading(false);
        });
    }, [connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token, userId, userName]);

    const refreshAppRoleRef = useRef(refreshAppRole);
    refreshAppRoleRef.current = refreshAppRole;

    useEffect(() => {
        refreshAppRole();
    }, [refreshAppRole]);

    const sceneWidgetSignature = useMemo(() => {
        return entities
            .filter((entity) => isWidgetControl(entity?.entity_id))
            .map((entity) => `${entity.entity_id}|${entity.attributes?.friendly_name || ''}`)
            .sort()
            .join('||');
    }, [entities]);

    const sceneWidgetScenes = useMemo(() => {
        return entities
            .filter((entity) => isWidgetControl(entity?.entity_id))
            .map((entity) => ({
                entity_id: entity.entity_id,
                name: entity.attributes?.friendly_name || entity.entity_id,
            }))
            .sort((a, b) => a.name.localeCompare(b.name));
        // sceneWidgetSignature is the stable key; entities is read from this render.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [sceneWidgetSignature]);

    useEffect(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) return;
        registerForPushNotificationsAsync().catch(() => {});
        startSceneWidgetSync();
    }, [connectionConfig.loaded, connectionConfig.adminUrl, userId]);

    useEffect(() => {
        if (!connectionConfig.loaded) return;
        syncSceneWidgetScenes(sceneWidgetScenes);
    }, [connectionConfig.loaded, connectionConfig.url, connectionConfig.token, userId, sceneWidgetScenes]);

    const reloadCameras = useCallback(() => {
        if (!connectionConfig.loaded || !connectionConfig.adminUrl) {
            if (connectionConfig.loaded) setFrigateConfigResolved(true);
            return undefined;
        }
        if (!hasAppUserIdentity(userId, userName)) {
            setBackendCameras(null);
            setUserHomeCameras(null);
            setRoleCameraAccess(null);
            return undefined;
        }
        let cancelled = false;
        fetchRoleCameras({
            adminUrl: connectionConfig.adminUrl,
            token: connectionConfig.token,
            userId,
            username: userName,
        })
            .then((result) => {
                if (cancelled) return;
                setBackendCameras(result.cameras);
                setFrigateCameras(result.cameras);
                setHaCameras([]);
                setUserHomeCameras(Array.isArray(result.homeCameras) ? result.homeCameras : []);
                setCamerasGloballyEnabled(result.camerasGloballyEnabled !== false);
                setRoleCameraAccess(
                    result.allCameras !== false || (Array.isArray(result.cameras) && result.cameras.length > 0),
                );
            })
            .catch((e) => logOperationalIssue('Cameras', e))
            .finally(() => {
                if (!cancelled) setFrigateConfigResolved(true);
            });
        return () => { cancelled = true; };
    }, [connectionConfig.loaded, connectionConfig.adminUrl, connectionConfig.token, userId, userName]);

    useEffect(() => {
        return reloadCameras();
    }, [reloadCameras]);

    // Owner status — used to show the global camera on/off switch only to the HA owner.
    useEffect(() => {
        const adminUrl = connectionConfig.adminUrl;
        if ((!userName && !userId) || !adminUrl) {
            setIsHaOwner(false);
            return;
        }
        let cancelled = false;
        (async () => {
            try {
                const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
                const qs = new URLSearchParams();
                if (userName) qs.set('username', String(userName));
                if (userId) qs.set('userId', String(userId));
                const res = await authFetch(`${base}api/auth/owner-status?${qs.toString()}`);
                const data = await res.json().catch(() => ({}));
                if (!cancelled) setIsHaOwner(!!data.isOwner);
            } catch {
                if (!cancelled) setIsHaOwner(false);
            }
        })();
        return () => { cancelled = true; };
    }, [userName, userId, connectionConfig.adminUrl]);

    const handleDisableCameras = useCallback(() => {
        Alert.alert(
            'Hide cameras for everyone?',
            'No one will see any camera, on any device, until you turn this back on with an emailed code.',
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Hide Cameras',
                    style: 'destructive',
                    onPress: async () => {
                        setCameraTogglingOff(true);
                        try {
                            const result = await disableCamerasGloballyApi(connectionConfig.adminUrl, userName);
                            if (result.ok) {
                                setCamerasGloballyEnabled(false);
                                setBackendCameras([]);
                                setFrigateCameras([]);
                                setUserHomeCameras([]);
                            } else {
                                Alert.alert('Error', result.error || 'Could not hide cameras.');
                            }
                        } catch {
                            Alert.alert('Error', 'Network error. Please try again.');
                        } finally {
                            setCameraTogglingOff(false);
                        }
                    },
                },
            ],
        );
    }, [connectionConfig.adminUrl, userName]);

    const openEnableCamerasFlow = useCallback(async () => {
        setEnableCamerasError('');
        setEnableCamerasCode('');
        setEnableCamerasStep('request');
        setShowEnableCamerasModal(true);
        setEnableCamerasBusy(true);
        try {
            const result = await requestEnableCamerasApi(connectionConfig.adminUrl, userName);
            if (result.ok) {
                setEnableCamerasStep('code');
            } else {
                setEnableCamerasError(result.error || 'Could not send the code email.');
            }
        } catch {
            setEnableCamerasError('Network error. Please try again.');
        } finally {
            setEnableCamerasBusy(false);
        }
    }, [connectionConfig.adminUrl, userName]);

    const submitEnableCamerasCode = useCallback(async () => {
        if (!enableCamerasCode.trim()) {
            setEnableCamerasError('Enter the 6-digit code from your email.');
            return;
        }
        setEnableCamerasBusy(true);
        setEnableCamerasError('');
        try {
            const result = await verifyEnableCamerasApi(connectionConfig.adminUrl, userName, enableCamerasCode.trim());
            if (result.ok) {
                setCamerasGloballyEnabled(true);
                setShowEnableCamerasModal(false);
                reloadCameras();
            } else {
                setEnableCamerasError(result.error || 'Incorrect code.');
            }
        } catch {
            setEnableCamerasError('Network error. Please try again.');
        } finally {
            setEnableCamerasBusy(false);
        }
    }, [connectionConfig.adminUrl, userName, enableCamerasCode, reloadCameras]);

    useEffect(() => {
        if (rolesLoading || !Array.isArray(allowedScreens)) return;
        const current = activeTab === 'ai' ? 'butler' : activeTab;
        if (current !== 'home' && current !== 'settings' && !canShowScreen(allowedScreens, current)) {
            setActiveTab('home');
        }
    }, [allowedScreens, activeTab, rolesLoading]);

    const systemHealth = useHaSystemHealth({ entities, haStatus, adminStatus });

    const loadHint = useMemo(() => {
        if (!connectionConfig.loaded) return 'Opening home…';
        if (haStatus === HA_STATUS.LOADING) return 'Connecting to Home Assistant…';
        if (haStatus === HA_STATUS.DISCONNECTED) return 'Reconnecting to Home Assistant…';
        if (haStatus === HA_STATUS.AUTH_FAILED) return 'Home Assistant sign-in failed';
        if (adminStatus === ADMIN_STATUS.UNKNOWN && !badgeConfig) return 'Loading home settings…';
        if (rolesLoading) return 'Loading account…';
        if (!registryReady) return 'Loading rooms…';
        if (!Array.isArray(entities) || entities.length === 0) return 'Loading devices…';
        if (!frigateConfigResolved) return 'Loading cameras…';
        return '';
    }, [
        connectionConfig.loaded,
        haStatus,
        adminStatus,
        badgeConfig,
        rolesLoading,
        registryReady,
        frigateConfigResolved,
        entities,
    ]);

    const callService = useCallback((domain, serviceName, serviceData) => {
        if (!systemHealth.canControlHa) {
            return Promise.reject(new Error('Home Assistant is not connected'));
        }
        if (service.current) {
            // ── Optimistic update ────────────────────────────────────────────
            // For light/switch/fan toggles, instantly flip the UI state so the
            // user sees the change immediately without waiting for the HA event.
            const entityId = serviceData?.entity_id;
            if (entityId && typeof entityId === 'string') {
                if (domain === 'light') {
                    rememberLightCommand(entityId, serviceName, serviceData);
                    pendingEntityEventsRef.current.delete(entityId);
                    setEntities((prev) => {
                        const index = prev.findIndex((e) => e.entity_id === entityId);
                        if (index === -1) return prev;
                        const next = [...prev];
                        next[index] = applyLightServiceToEntity(prev[index], serviceName, serviceData);
                        return next;
                    });
                } else if (domain === 'climate') {
                    setEntities((prev) =>
                        prev.map((e) =>
                            e.entity_id === entityId
                                ? applyClimateServiceToEntity(e, serviceName, serviceData)
                                : e,
                        ),
                    );
                } else {
                    // Only optimistically change state for services that actually mean a new entity state.
                    // volume_*/remote.send_command/etc. must NOT fall through to on↔off toggle —
                    // that was flipping Samsung TV "on"→"off" when adjusting volume and breaking play/pause.
                    setEntities((prev) => {
                        const index = prev.findIndex((e) => e.entity_id === entityId);
                        if (index === -1) return prev;

                        const current = prev[index];
                        let nextState = null;

                        if (serviceName === 'turn_on') nextState = 'on';
                        else if (serviceName === 'turn_off') nextState = 'off';
                        else if (serviceName === 'toggle') {
                            nextState = current.state === 'on' ? 'off' : 'on';
                        } else if (serviceName === 'media_pause') {
                            // Samsung often stays "on" — don't fake "paused" or the UI gets stuck.
                            if (current.state === 'playing' || current.state === 'buffering') {
                                nextState = 'paused';
                            }
                        } else if (serviceName === 'media_play') {
                            if (current.state === 'paused' || current.state === 'idle') {
                                nextState = 'playing';
                            }
                        }

                        if (nextState == null || nextState === current.state) return prev;

                        const next = [...prev];
                        next[index] = { ...current, state: nextState };
                        return next;
                    });
                }
            }
            // ────────────────────────────────────────────────────────────────

            return service.current.callService(domain, serviceName, serviceData)
                .then((result) => {
                    console.log('[callService] OK', domain, serviceName, serviceData, result ?? null);
                    return result;
                })
                .catch((err) => {
                    console.warn('[callService] Failed:', domain, serviceName, err?.message ?? err);
                    // Revert optimistic update on failure by re-fetching states
                    service.current?.getStates?.()?.then(states => {
                        if (states) setEntities(states);
                    });
                    return Promise.reject(err);
                });
        }
        console.warn('[callService] HA service not connected');
        return Promise.resolve();
    }, [systemHealth.canControlHa]);

    const callServiceRef = useRef(callService);
    callServiceRef.current = callService;
    const fetchMappingsRef = useRef(fetchMappings);
    fetchMappingsRef.current = fetchMappings;
    const onToggleLockStable = useCallback((entityId, state) => {
        const isUnlocked = state === 'unlocked' || state === 'open';
        callServiceRef.current('lock', isUnlocked ? 'lock' : 'unlock', { entity_id: entityId });
    }, []);
    const coverMappingsRef = useRef(coverMappings);
    coverMappingsRef.current = coverMappings;
    const onControlCoverStable = useCallback((entityId, action) => {
        const mapping = (coverMappingsRef.current || []).find((m) => m.entity_id === entityId);
        const backward = mapping?.coverDirection === 'backward';
        const service = backward && action === 'open_cover'
            ? 'close_cover'
            : backward && action === 'close_cover'
                ? 'open_cover'
                : action;
        callServiceRef.current('cover', service, { entity_id: entityId });
    }, []);
    const onOpenDoorStable = useCallback((entityId) => {
        callServiceRef.current('script', 'turn_on', { entity_id: entityId });
    }, []);
    const onHomeAccessSaved = useCallback(() => {
        fetchMappingsRef.current?.();
    }, []);
    const onQuickScenesUpdated = useCallback((ids) => {
        setAllowedQuickScenes(ids);
    }, []);
    const openAccountSwitcher = useCallback(() => setShowAccountSwitcher(true), []);
    const openActiveUsers = useCallback(() => setShowActiveUsers(true), []);

    // Intercom disabled for now.
    // useEffect(() => {
    //     setIntercomUnlockService(callService);
    //     return () => setIntercomUnlockService(null);
    // }, [callService]);

    const handleScenePress = useCallback((sceneId) => {
        console.log('Scene pressed:', sceneId);
        const domain = sceneId.split('.')[0];
        callService(domain, 'turn_on', { entity_id: sceneId });
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
    }, [callService]);



    const handleRoomPress = useCallback((room) => {
        ensureSensorMappings();
        if (!canEnterRoom(room?.area_id, appRole, badgeConfig)) return;
        if (activeTab === 'rooms') {
            setRoomPageBootstrap(room.area_id, room.name, {
                picture: room.picture,
                badgeConfig,
                entities,
                registryAreas,
                registryDevices,
                registryEntities,
                musicAssistantEntryIds,
                lightMappings,
                sensorMappings,
                coverMappings,
                coverWindows,
                mediaMappings,
                climateMappings,
                entityVisibility,
                haUrl: connectionConfig.url,
                haUrlLive: connectionConfig.haUrlLive,
                haUrlLocal: connectionConfig.haUrlLocal,
                haToken: connectionConfig.token,
                adminUrl: connectionConfig.adminUrl,
                adminUrlLocal: connectionConfig.adminUrlLocal,
                appRole,
            });
            router.push({
                pathname: '/room',
                params: {
                    area_id: room.area_id,
                    name: room.name,
                    picture: room.picture
                }
            });
        } else {
            setSelectedRoom(room);
            setRoomSheetVisible(true);
        }
    }, [
        activeTab,
        entities,
        badgeConfig,
        registryAreas,
        registryDevices,
        registryEntities,
        musicAssistantEntryIds,
        lightMappings,
        sensorMappings,
        coverMappings,
        coverWindows,
        mediaMappings,
        climateMappings,
        entityVisibility,
        connectionConfig.url,
        connectionConfig.token,
        connectionConfig.adminUrl,
        appRole,
        router,
        ensureSensorMappings,
    ]);

    const roomPressRef = useRef(handleRoomPress);
    roomPressRef.current = handleRoomPress;
    const stableRoomPress = useCallback((room) => {
        roomPressRef.current?.(room);
    }, []);
    const openRoomsTab = useCallback(() => setActiveTab('rooms'), []);
    const openCctvTab = useCallback(() => setActiveTab('cctv'), []);
    const onHomeCamerasUpdated = useCallback((ids) => {
        setUserHomeCameras(Array.isArray(ids) ? ids : []);
    }, []);

    const handleTabPress = useCallback((tabId) => {
        const permissionId = tabId === 'ai' ? 'butler' : tabId;
        if (
            !rolesLoading
            && permissionId !== 'home'
            && permissionId !== 'settings'
            && !canShowScreen(allowedScreens, permissionId)
        ) {
            return;
        }
        if (tabId === 'tablet') {
            router.push('/dashboard-v2-tablet');
        } else if (tabId === 'butler') {
            setAiTabVisited(true);
            setActiveTab('ai');
        } else {
            setActiveTab(tabId);
        }
    }, [allowedScreens, router, rolesLoading]);

    const handleSettingChange = useCallback((key, val) => {
        if (key === 'showFamily') setShowFamily(val);
        if (key === 'autoRoomVisit') setAutoRoomVisit(val);
        if (key === 'autoRoomResume') setAutoRoomResume(val);
        if (key === 'showPreferenceButton') setShowPreferenceButton(val);
    }, []);

    const handleNetworkPress = useCallback(() => setShowNetworkModal(true), []);
    const handleAiExit = useCallback(() => {
        setActiveTab('home');
        setAiTabVisited(false); // unmount BrainView → resets chat history + WS session
    }, []);

    const getRoomsWithCounts = () => {
        const sourceAreas = filterRoomsForRole(
            getSelectedAreasForDashboard(registryAreas, badgeConfig),
            appRole,
            badgeConfig,
        );

        if (!sourceAreas || sourceAreas.length === 0) return [];

        // Helper: Resolve the best display name for an area
        // HA area registry confirmed returns proper friendly names (e.g. "Master Bedroom" for area_id "bedroom")
        const resolveDisplayName = (areaId, currentName) => {
            // 1. Check HA registry for the canonical friendly name
            const regArea = registryAreas.find(ra => ra.area_id === areaId);
            if (regArea?.name) return regArea.name;
            // 2. Check config selected_areas for a user-defined friendly name
            const configArea = badgeConfig?.selected_areas?.find(sa => sa.area_id === areaId);
            if (configArea?.name) return configArea.name;
            // 3. If currentName exists and differs from area_id, use it
            if (currentName && currentName !== areaId) return currentName;
            // 4. Last resort: format the area_id (replace underscores, title case)
            return (areaId || '')
                .replace(/_/g, ' ')
                .replace(/\b\w/g, c => c.toUpperCase());
        };

        const deviceAreaById = new Map();
        for (const device of registryDevices) {
            if (device?.id && device.area_id) deviceAreaById.set(device.id, device.area_id);
        }
        const deviceCountByArea = new Map();
        const presenceByArea = new Map();
        for (const entry of registryEntities) {
            const deviceArea = entry?.device_id ? deviceAreaById.get(entry.device_id) : null;
            const areas = new Set();
            if (entry?.area_id) areas.add(entry.area_id);
            if (deviceArea) areas.add(deviceArea);
            const isPresence = entry?.entity_id?.startsWith('binary_sensor.espresense_');
            for (const areaId of areas) {
                deviceCountByArea.set(areaId, (deviceCountByArea.get(areaId) || 0) + 1);
                if (isPresence) presenceByArea.set(areaId, true);
            }
        }

        const statsByAreaId = new Map();
        const computeRoomStats = (area) => {
            const cached = statsByAreaId.get(area.area_id);
            if (cached) return cached;
            const resolvedArea = {
                ...area,
                name: resolveDisplayName(area.area_id, area.name),
            };

            const roomEntities = getRoomEntities(
                resolvedArea,
                registryDevices,
                registryEntities,
                entities,
                sensorMappings,
                coverMappings,
                mediaMappings,
                musicAssistantEntryIds,
                climateMappings,
                entityVisibility,
            );

            const activeLights = countActiveCountableLights(roomEntities.lights);

            const activeAC = roomEntities.climates.filter(isClimatePoweredOn).length;

            const activeCovers = roomEntities.covers.filter(c => isCoverUiOpen(c)).length;

            const activeDoors = roomEntities.doors.filter(d => {
                const s = d.stateObj?.state?.toLowerCase();
                if (!s) return false;
                return s === 'open' || s === 'on' || s === 'true' || s === '1';
            }).length;

            const hasPresenceSensor = presenceByArea.get(area.area_id) === true;

            const stats = {
                ...resolvedArea,
                deviceCount: deviceCountByArea.get(area.area_id) || 0,
                activeLights,
                activeAC,
                activeCovers,
                activeDoors,
                hasPresenceSensor,
                _entities: roomEntities,
            };
            statsByAreaId.set(area.area_id, stats);
            return stats;
        };

        const computedRooms = sourceAreas.map(computeRoomStats);

        const parentRooms = filterParentRoomsForDashboard(computedRooms, registryAreas, badgeConfig).map((room) => {
            const group = getRoomAreaGroup(room, registryAreas, badgeConfig, computedRooms)
                .filter((area) => areaAllowedForRole(area.area_id, appRole, badgeConfig));
            if (group.length <= 1) return room;

            const merged = {
                deviceCount: 0,
                activeLights: 0,
                activeAC: 0,
                activeCovers: 0,
                activeDoors: 0,
                hasPresenceSensor: false,
            };

            for (const area of group) {
                const stats = area.area_id === room.area_id
                    ? room
                    : computeRoomStats(area);
                merged.deviceCount += stats.deviceCount || 0;
                // Lights badge = parent area only (sub-rooms like Toilet keep their own tab counts).
                if (area.area_id === room.area_id) {
                    merged.activeLights += stats.activeLights || 0;
                }
                merged.activeAC += stats.activeAC || 0;
                merged.activeCovers += stats.activeCovers || 0;
                merged.activeDoors += stats.activeDoors || 0;
                if (stats.hasPresenceSensor) merged.hasPresenceSensor = true;
            }

            return { ...room, ...merged };
        });

        if (savedRoomOrder && savedRoomOrder.length > 0) {
            return parentRooms.sort((a, b) => {
                const indexA = savedRoomOrder.indexOf(a.area_id);
                const indexB = savedRoomOrder.indexOf(b.area_id);

                const valA = indexA === -1 ? 9999 : indexA;
                const valB = indexB === -1 ? 9999 : indexB;

                return valA - valB;
            });
        }

        return parentRooms;
    };

    const liveRoomsWithCounts = useMemo(() => getRoomsWithCounts(), [
        badgeConfig,
        registryAreas,
        registryDevices,
        registryEntities,
        entitiesForHomeStats,
        sensorMappings,
        coverMappings,
        mediaMappings,
        musicAssistantEntryIds,
        savedRoomOrder,
        climateMappings,
        entityVisibility,
        appRole,
    ]);
    const roomsWithCounts = (() => {
        const live = liveRoomsWithCounts;
        const cached = filterRoomsForRole(
            cachedRoomsForHome(cachedHomeRooms, badgeConfig),
            appRole,
            badgeConfig,
        );
        const next = (live.length ? live : cached.length ? cached : lastRoomsRef.current) || [];
        if (next.length) lastRoomsRef.current = next;
        return next;
    })();
    if (snapshotRef.current) snapshotRef.current.rooms = roomsWithCounts;

    const canSeeHomeCameras = roleCanSeeCameras(appRole, allowedScreens) || roleCameraAccess === true;

    const displayCameras = useMemo(() => {
        if (!camerasGloballyEnabled) return [];
        if (!canSeeHomeCameras) return [];
        const base = Array.isArray(backendCameras) && backendCameras.length > 0
            ? backendCameras
            : camerasForRoleDisplay(
                frigateCameras,
                haCameras,
                appRole,
                badgeConfig?.selected_cameras,
            );
        return frigateCamerasOnly(base);
    }, [camerasGloballyEnabled, canSeeHomeCameras, backendCameras, frigateCameras, haCameras, appRole, badgeConfig?.selected_cameras]);

    const homeCameraIds = useMemo(() => {
        if (!canSeeHomeCameras) return [];
        if (!Array.isArray(userHomeCameras) || userHomeCameras.length === 0) return [];
        return filterHomeCameraIds(userHomeCameras, displayCameras);
    }, [displayCameras, userHomeCameras, canSeeHomeCameras]);

    /**
     * Lights for the modal — exact same entities each room card uses for badges.
     * (Avoids registry/area mismatches that made the header count disagree with rooms.)
     */
    const roomLightsForModal = useMemo(() => {
        const byId = new Map();
        for (const room of roomsWithCounts) {
            const lights = filterCountableLights(room._entities?.lights || []);
            for (const l of lights) {
                if (byId.has(l.entity_id)) continue;
                const stateObj = l.stateObj || entities.find((e) => e.entity_id === l.entity_id);
                if (!stateObj || stateObj.state === 'unavailable') continue;
                byId.set(l.entity_id, {
                    entity_id: l.entity_id,
                    state: stateObj.state,
                    attributes: {
                        ...(stateObj.attributes || {}),
                        friendly_name: l.displayName
                            || stateObj.attributes?.friendly_name
                            || l.entity_id,
                    },
                    area_id: room.area_id,
                    externalSwitchEntityId: l.externalSwitchEntityId || null,
                });
            }
        }
        return [...byId.values()];
    }, [roomsWithCounts, entities]);

    const roomClimatesForModal = useMemo(
        () => collectRoomClimatesForModal(roomsWithCounts, entities),
        [roomsWithCounts, entities],
    );

    // Header quantity = same units as the lights / AC sheets
    const lightsOn = useMemo(
        () => roomsWithCounts.reduce((sum, r) => sum + (r.activeLights || 0), 0),
        [roomsWithCounts],
    );
    const acOn = useMemo(
        () => roomClimatesForModal.filter(isClimatePoweredOn).length,
        [roomClimatesForModal],
    );

    const butlerVoiceContext = useMemo(() => ({
        userName,
        time: new Date().toLocaleTimeString(),
        rooms: roomsWithCounts.map(room => ({
            name: room.name,
            area_id: room.area_id,
        })),
    }), [userName, roomsWithCounts]);

    const handleRoomReorder = (data) => {
        const reorderedIds = data.map((r) => r.area_id);
        const fallbackIds = roomsWithCounts.map((a) => a.area_id);
        setSavedRoomOrder((prev) => {
            const newOrder = mergeRoomOrder(prev, reorderedIds, fallbackIds);
            roomOrderSavingRef.current = true;
            persistRoomOrder({
                adminUrl: connectionConfigRef.current?.adminUrl,
                token: connectionConfigRef.current?.token,
                profileId: profileIdRef.current,
                order: newOrder,
            }).then((result) => {
                if (result?.config) {
                    const merged = mergeIncomingBadgeConfig(null, result.config);
                    const next = parentIdsFromConfig(merged);
                    if (next.length) setSavedRoomOrder(next);
                    setBadgeConfig((cfg) => mergeIncomingBadgeConfig(cfg, result.config));
                }
            }).finally(() => {
                roomOrderSavingRef.current = false;
            });
            return newOrder;
        });
    };

    // iPhone and iPad keep the existing inset. Android landscape gets one
    // content column past the sidebar so titles are not drawn underneath it.
    const sidebarPadding = isLandscape && Platform.OS !== 'android' ? leadingPadding(80) : {};
    const androidSidebarInset = Platform.OS === 'android' && isLandscape ? 88 : 0;

    const availableFloors = useMemo(() =>
        registryFloors.sort((a, b) => (a.level || 0) - (b.level || 0)),
        [registryFloors]
    );

    const filteredRooms = useMemo(() =>
        roomsWithCounts.filter(room => {
            const area = registryAreas.find(a => a.area_id === room.area_id);
            if (availableFloors.length === 0) return true;
            if (!selectedFloor) return true;
            const areaFloorId = area ? (area.floor_id || area.floor) : null;
            return areaFloorId === selectedFloor;
        }),
        [roomsWithCounts, registryAreas, availableFloors, selectedFloor]
    );

    const doorSensors = useMemo(
        () => lockModalContactSensors(entities, sensorMappings),
        [homeDeviceKey, sensorMappings],
    );
    const doorOpeners = useMemo(() => doorOpenScripts(entities), [homeDeviceKey]);

    const homeLocks = useMemo(() => filterHomeLocks(entities, {
        selectedLockIds,
        registryEntities,
        registryDevices,
        selectedAreaIds: (badgeConfig?.selected_areas || []).map((a) => a?.area_id).filter(Boolean),
    }), [homeDeviceKey, selectedLockIds, registryEntities, registryDevices, badgeConfig?.selected_areas]);
    const lockEntities = useMemo(
        () => entities.filter((e) => e.entity_id?.startsWith('lock.')),
        [homeDeviceKey],
    );

    // Garage door covers for home screen (global, not per-room) — shutters now live inside room curtains
    const homeCovers = useMemo(() => {
        const garageOnly = ['garage'];
        return coverMappings
            .filter(m => {
                if (!garageOnly.includes(m.coverType)) return false;
                // If selectedCoverIds is configured, filter by it; null = show all
                if (selectedCoverIds !== null) return selectedCoverIds.includes(m.entity_id);
                return true;
            })
            .map(m => {
                const stateObj = entities.find(e => e.entity_id === m.entity_id);
                if (!stateObj) return null;
                const position = stateObj.attributes?.current_position ?? null;
                const backward = m.coverDirection === 'backward';
                // Use position if available (more reliable than state string)
                // < 5% open  → treat as closed  (nearly fully closed)
                // >= 5% open → treat as open
                // Backward flips Home Assistant open and closed.
                let isOpen;
                if (backward && stateObj.state === 'closed') {
                    isOpen = true;
                } else if (!backward && stateObj.state === 'closed') {
                    isOpen = false;
                } else if (position !== null) {
                    const ui = backward ? 100 - Number(position) : Number(position);
                    isOpen = ui >= 5;
                } else {
                    const haOpen = stateObj.state === 'open' || stateObj.state === 'opening';
                    isOpen = backward ? stateObj.state === 'closing' : haOpen;
                }
                const reg = registryEntities.find((row) => row.entity_id === m.entity_id);
                const device = reg?.device_id
                    ? registryDevices.find((row) => row.id === reg.device_id)
                    : null;
                return {
                    entity_id: m.entity_id,
                    coverType: m.coverType,
                    name: haEntityDisplayName({
                        entityId: m.entity_id,
                        state: stateObj,
                        registryEntity: reg,
                        device,
                    }),
                    state: stateObj.state,
                    position,
                    isOpen,
                    isOpening: backward ? stateObj.state === 'closing' : stateObj.state === 'opening',
                    isClosing: backward ? stateObj.state === 'opening' : stateObj.state === 'closing',
                    garageDurationMs: m.garageDuration ? m.garageDuration * 1000 : 20000,
                    garageOpenStyle: m.garageOpenStyle === 'middle' ? 'middle' : 'up',
                };
            })
            .filter(Boolean);
    }, [coverMappings, homeDeviceKey, selectedCoverIds, registryEntities, registryDevices]);

    if (!bootReady) {
        return (
            <View style={styles.container}>
                <Stack.Screen options={{ headerShown: false }} />
                <LinearGradient
                    colors={['#09091A', '#09091A', '#09091A']}
                    style={styles.background}
                />
            </View>
        );
    }

    return (
        <View style={styles.container}>
            <Stack.Screen options={{ headerShown: false }} />
            <LinearGradient
                colors={['#09091A', '#09091A', '#09091A']}
                style={styles.background}
            />
            <StatusBar style="light" />

            <NotificationModal
                visible={showNotifications}
                notifications={notifications}
                onClose={() => setShowNotifications(false)}
                onClearAll={handleClearNotifications}
                onOpen={refreshNotifications}
                onIgnore={ignoreAlert}
            />

            {showButlerCall ? (
                <ButlerVoiceModal
                    visible={showButlerCall}
                    onClose={handleButlerCallClose}
                    onSwitchToChat={handleButlerSwitchToChat}
                    context={butlerVoiceContext}
                />
            ) : null}

            {/* Alert modal — shown when user taps a push notification */}
            <AlertNotificationModal
                visible={!!alertNotif}
                title={alertNotif?.title}
                body={alertNotif?.body}
                category={alertNotif?.category}
                kind={alertNotif?.kind || alertNotif?.data?.kind}
                level={alertNotif?.level || alertNotif?.data?.level}
                timestamp={alertNotif?.timestamp}
                entityId={alertNotif?.entityId || alertNotif?.data?.entity_id || ''}
                onIgnore={ignoreAlert}
                onDismiss={() => setAlertNotif(null)}
                onViewAll={() => { setAlertNotif(null); setShowNotifications(true); }}
            />

            {/* Security alert — shown when home is armed and a lock/cover is open */}
            <SecurityAlertModal
                visible={securityAlertVisible}
                items={securityAlertItems}
                armedState={alarmState}
                onDismiss={() => { setSecurityAlertDismissed(true); setSecurityAlertVisible(false); }}
            />

            {locksModalVisible && (
                <LocksModal
                    visible={locksModalVisible}
                    locks={entities.filter(e => e.entity_id.startsWith('lock.'))}
                    lockPassageConfigs={lockPassageConfigs}
                    entities={entities}
                    doorSensors={doorSensors}
                    doorOpeners={doorOpeners}
                    onOpenDoor={(entityId) => callService('script', 'turn_on', { entity_id: entityId })}
                    onClose={() => setLocksModalVisible(false)}
                    isArmed={!!badgeConfig?.locks_armed}
                    onArmToggle={handleLockArmToggle}
                    adminUrl={connectionConfig.adminUrl}
                    haToken={connectionConfig.token}
                />
            )}

            {devicesToggleVisible && (
                <DevicesToggleModal
                    visible={devicesToggleVisible}
                    kind={devicesToggleKind}
                    devices={
                        devicesToggleKind === 'lights'
                            ? roomLightsForModal
                            : roomClimatesForModal
                    }
                    rooms={roomsWithCounts}
                    registryAreas={registryAreas}
                    registryDevices={registryDevices}
                    registryEntities={registryEntities}
                    lightMappings={lightMappings}
                    adminUrl={connectionConfig.adminUrl}
                    adaptiveLightingEnabled={badgeConfig?.adaptive_lighting_enabled === true}
                    onClose={() => setDevicesToggleVisible(false)}
                    onToggle={callService}
                />
            )}


            {showNetworkModal && (
                <NetworkModal
                    visible={showNetworkModal}
                    onClose={() => setShowNetworkModal(false)}
                    config={badgeConfig}
                    entities={entities}
                    onToggle={callService}
                />
            )}

            <AccountSwitcherModal
                visible={showAccountSwitcher}
                onClose={() => setShowAccountSwitcher(false)}
                onSwitched={handleAccountSwitched}
                onAddAccount={handleAddAccount}
                onEditHome={handleEditHome}
            />

            <ActiveUsersSheetModal
                visible={showActiveUsers}
                onClose={() => setShowActiveUsers(false)}
                users={activeUsers}
                loading={activeUsersLoading}
                error={activeUsersError}
                onRefresh={refetchActiveUsers}
                showHistory={isHaOwner}
            />

            <View style={androidSidebarInset ? [{ flex: 1 }, leadingPadding(androidSidebarInset)] : { flex: 1 }}>
            {/* ===== HOME TAB ===== */}
            <View
                style={[{ flex: 1 }, activeTab !== 'home' && activeTab !== 'ai' && { display: 'none' }]}
                pointerEvents={activeTab === 'ai' ? 'none' : 'auto'}
            >
                <ScrollView contentContainerStyle={[styles.content, isLandscape && sidebarPadding]}>
                    <HeaderV2
                        weather={weather}
                        cityName={cityName}
                        userName={userName}
                        humidity={humidity}
                        indoorTemp={indoorTemp}
                        onBellPress={handleBellPress}
                        unreadCount={notifUnread}
                        onUserPress={openAccountSwitcher}
                        activeUsersCount={activeUsers.length}
                        onActiveUsersPress={showFamily ? openActiveUsers : undefined}
                        loadHint={loadHint}
                    />
                    <StatusBadges
                        lightsOn={lightsOn}
                        acOn={acOn}
                        onPress={handleBadgePress}
                        locks={lockEntities}
                        lockPassageConfigs={lockPassageConfigs}
                        entities={entitiesForHomeStats}
                        doorSensors={doorSensors}
                        doorOpeners={doorOpeners}
                    />
                    <HaSystemBanner banner={systemHealth.banner} />

                    <QuickScenes
                        scenes={quickScenesData}
                        onScenePress={handleScenePress}
                        adminUrl={connectionConfig?.adminUrl}
                        onScenesUpdated={onQuickScenesUpdated}
                        columns={homeColumns}
                    />

                    <HomeAccess
                        isHomeActive={activeTab === 'home'}
                        locks={homeLocks}
                        covers={homeCovers}
                        columns={homeColumns}
                        allLockEntities={lockEntities}
                        haEntities={entitiesForHomeStats}
                        lockPassageConfigs={lockPassageConfigs}
                        adminUrl={connectionConfig.adminUrl}
                        haToken={connectionConfig.token}
                        onConfigSaved={onHomeAccessSaved}
                        doorOpeners={doorOpeners}
                        doorSensors={doorSensors}
                        onOpenDoor={onOpenDoorStable}
                        onToggleLock={onToggleLockStable}
                        onControlCover={onControlCoverStable}
                    />

                    <RoomsList
                        rooms={roomsWithCounts}
                        registryEntities={registryEntities}
                        registryDevices={registryDevices}
                        allEntities={entitiesForHomeStats}
                        onRoomPress={stableRoomPress}
                        onAllRoomsPress={openRoomsTab}
                        layout={androidTabletLayout || isTablet ? 'tablet-home' : 'horizontal'}
                        columns={androidTabletLayout ? androidHomeRoomColumns : homeRoomColumns}
                        tabletPreviewCount={6}
                        haUrl={haHttpUrl}
                        haToken={connectionConfig.token}
                        sensorMappings={sensorMappings}
                    />

                    {canSeeHomeCameras ? (
                    <HomeCameraStrip
                        frigateCameras={displayCameras}
                        selectedCameraNames={homeCameraIds}
                        frigateService={frigateService.current}
                        onCameraPress={handleFrigateCameraPress}
                        onAllCamerasPress={openCctvTab}
                        adminUrl={connectionConfig.adminUrl}
                        canEdit
                        availableCameras={displayCameras}
                        persistToServer={!!connectionConfig.adminUrl}
                        userId={userId}
                        username={userName}
                        selectionStorageKey={`home_cameras:${profileIdRef.current || ''}:${userId || userName || 'user'}`}
                        onCamerasUpdated={onHomeCamerasUpdated}
                        cameraSensors={badgeConfig?.camera_sensors || EMPTY_CAMERA_SENSORS}
                        haEntities={entitiesForHomeStats}
                        columns={cameraColumns}
                        live={activeTab === 'home' && !showFrigateModal && (Platform.OS !== 'android' || screenFocused)}
                    />
                    ) : null}
                </ScrollView>
            </View>

            {/* ===== ROOMS TAB ===== */}
            <View style={[{ flex: 1 }, activeTab !== 'rooms' && { display: 'none' }]}>
                {Platform.OS !== 'android' || activeTab === 'rooms' ? (
                <ScrollView
                        style={{ flex: 1 }}
                        contentContainerStyle={[styles.content, { marginTop: 60, paddingBottom: 120 }, isLandscape && sidebarPadding]}
                        showsVerticalScrollIndicator={false}
                        keyboardShouldPersistTaps="handled"
                    >
                        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                            <Text style={styles.sectionTitle}>Rooms</Text>
                            <TouchableOpacity onPress={() => setIsReorderMode(!isReorderMode)}>
                                <Text style={{ color: '#8947ca', fontWeight: 'bold', fontSize: 16 }}>
                                    {isReorderMode ? 'Done' : 'Edit'}
                                </Text>
                            </TouchableOpacity>
                        </View>

                        {isReorderMode ? (
                            <View style={{ flex: 1, height: '100%' }}>
                                <DraggableRoomList
                                    rooms={filteredRooms}
                                    registryEntities={registryEntities}
                                    allEntities={entities}
                                    onOrderChange={handleRoomReorder}
                                />
                            </View>
                        ) : (
                            <>
                                {availableFloors.length > 0 && (
                                    <ScrollView 
                                        horizontal 
                                        showsHorizontalScrollIndicator={false}
                                        style={{ marginBottom: 20 }}
                                        contentContainerStyle={{ gap: 10, paddingRight: 10 }}
                                    >
                                        {availableFloors.map(floor => (
                                            <TouchableOpacity
                                                key={floor.floor_id}
                                                onPress={() => setSelectedFloor(floor.floor_id)}
                                                style={{
                                                    paddingVertical: 8,
                                                    paddingHorizontal: 16,
                                                    backgroundColor: selectedFloor === floor.floor_id ? '#8947ca' : 'rgba(255,255,255,0.1)',
                                                    borderRadius: 20
                                                }}
                                            >
                                                <Text style={{
                                                    color: selectedFloor === floor.floor_id ? 'white' : 'rgba(255,255,255,0.6)',
                                                    fontWeight: '600'
                                                }}>
                                                    {formatFloorLabel(floor.name || floor.floor_id, { expand: androidTabletLayout })}
                                                </Text>
                                            </TouchableOpacity>
                                        ))}
                                    </ScrollView>
                                )}

                                <RoomsList
                                    rooms={filteredRooms}
                                    registryEntities={registryEntities}
                                    registryDevices={registryDevices}
                                    allEntities={entitiesForHomeStats}
                                    onRoomPress={stableRoomPress}
                                    layout="grid"
                                    columns={androidTabletLayout ? androidRoomColumns : columns}
                                    haUrl={haHttpUrl}
                                    haToken={connectionConfig.token}
                                    sensorMappings={sensorMappings}
                                />
                            </>
                        )}
                    </ScrollView>
                ) : null}
            </View>

            {/* ===== CCTV TAB — WebViews only rendered when active (too heavy to keep in background) ===== */}
            <View style={[{ flex: 1 }, activeTab !== 'cctv' && { display: 'none' }]}>
                {Platform.OS === 'android' && activeTab !== 'cctv' ? null : !camerasGloballyEnabled ? (
                    <View style={{ flex: 1, marginTop: 60, paddingHorizontal: 20 }}>
                        <View style={[styles.cctvToggleRow, { paddingHorizontal: 0 }]}>
                            <Text style={styles.cctvSectionTitle}>Surveillance</Text>
                        </View>
                        <View style={styles.camerasHiddenBox}>
                            <MaterialCommunityIcons name="cctv-off" size={40} color="rgba(255,255,255,0.35)" />
                            <Text style={styles.cctvEmptyText}>Cameras are currently hidden</Text>
                            <Text style={styles.cctvEmptyHint}>
                                {isHaOwner
                                    ? 'You turned cameras off for everyone. Enter the emailed code to turn them back on.'
                                    : 'The owner has turned cameras off for everyone on this account. Ask them to turn cameras back on.'}
                            </Text>
                            {isHaOwner && (
                                <TouchableOpacity
                                    style={styles.enableCamerasBtn}
                                    onPress={openEnableCamerasFlow}
                                    activeOpacity={0.8}
                                >
                                    <MaterialCommunityIcons name="cctv" size={18} color="#fff" />
                                    <Text style={styles.enableCamerasBtnText}>Enable Cameras</Text>
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                ) : frigateConfigResolved && displayCameras.length === 0 ? (
                    <View style={{ flex: 1, marginTop: 60, paddingHorizontal: 20 }}>
                        <View style={[styles.cctvToggleRow, { paddingHorizontal: 0 }]}>
                            <Text style={styles.cctvSectionTitle}>Surveillance</Text>
                            <TouchableOpacity
                                style={styles.hideCamerasBtn}
                                onPress={() => router.push('/camera-watch-history')}
                                activeOpacity={0.75}
                            >
                                <MaterialCommunityIcons name="history" size={16} color="rgba(255,255,255,0.85)" />
                            </TouchableOpacity>
                            {isHaOwner && (
                                <TouchableOpacity
                                    style={styles.hideCamerasBtn}
                                    onPress={handleDisableCameras}
                                    disabled={cameraTogglingOff}
                                    activeOpacity={0.75}
                                >
                                    {cameraTogglingOff ? (
                                        <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
                                    ) : (
                                        <MaterialCommunityIcons name="eye-off-outline" size={16} color="rgba(255,255,255,0.6)" />
                                    )}
                                </TouchableOpacity>
                            )}
                        </View>
                        <Text style={styles.cctvEmptyText}>No cameras yet</Text>
                        <Text style={styles.cctvEmptyHint}>
                            Cameras are optional. Add Frigate or Home Assistant cameras when you have them.
                        </Text>
                    </View>
                ) : (
                    <View style={{ flex: 1, marginTop: 60 }}>
                        <View style={styles.cctvToggleRow}>
                            <Text style={styles.cctvSectionTitle}>Surveillance</Text>
                            <View style={styles.cctvToggleWrap}>
                                <View style={styles.cctvToggle}>
                                    <TouchableOpacity
                                        style={[styles.cctvToggleBtn, cctvView === 'cameras' && styles.cctvToggleBtnActive]}
                                        onPress={() => setCctvView('cameras')}
                                        activeOpacity={0.7}
                                    >
                                        <Text style={[styles.cctvToggleText, cctvView === 'cameras' && styles.cctvToggleTextActive]}>
                                            Cameras
                                        </Text>
                                    </TouchableOpacity>
                                    <TouchableOpacity
                                        style={[styles.cctvToggleBtn, cctvView === 'events' && styles.cctvToggleBtnActive]}
                                        onPress={() => setCctvView('events')}
                                        activeOpacity={0.7}
                                    >
                                        <Text style={[styles.cctvToggleText, cctvView === 'events' && styles.cctvToggleTextActive]}>
                                            Events
                                        </Text>
                                    </TouchableOpacity>
                                </View>
                                <TouchableOpacity
                                    style={styles.hideCamerasBtn}
                                    onPress={() => router.push('/camera-watch-history')}
                                    activeOpacity={0.75}
                                >
                                    <MaterialCommunityIcons name="history" size={16} color="rgba(255,255,255,0.85)" />
                                </TouchableOpacity>
                                {isHaOwner && (
                                    <TouchableOpacity
                                        style={styles.hideCamerasBtn}
                                        onPress={handleDisableCameras}
                                        disabled={cameraTogglingOff}
                                        activeOpacity={0.75}
                                    >
                                        {cameraTogglingOff ? (
                                            <ActivityIndicator size="small" color="rgba(255,255,255,0.6)" />
                                        ) : (
                                            <MaterialCommunityIcons name="eye-off-outline" size={16} color="rgba(255,255,255,0.6)" />
                                        )}
                                    </TouchableOpacity>
                                )}
                            </View>
                        </View>

                        <View style={[{ flex: 1 }, (cctvView !== 'cameras') && { display: 'none' }]}>
                            <CamerasList
                                frigateCameras={displayCameras}
                                service={frigateService.current}
                                mediaBase={`${connectionConfig.adminUrl || ''}|${connectionConfig.url || ''}|${mediaEpoch}`}
                                onCameraPress={handleFrigateCameraPress}
                                columns={isTablet || androidTabletLayout ? cameraColumns : columns}
                                uniform={isTablet || androidTabletLayout}
                                cameraSensors={badgeConfig?.camera_sensors || {}}
                                entityMap={haEntityMap}
                                active={activeTab === 'cctv' && cctvView === 'cameras' && !showFrigateModal}
                                scrollable
                                contentContainerStyle={[styles.content, isLandscape && sidebarPadding]}
                                userId={userId}
                                userName={userName}
                            />
                        </View>
                        {activeTab === 'cctv' && cctvView === 'events' ? (
                            <FrigateEventsFeed
                                adminUrl={connectionConfig.adminUrl}
                                authHeaders={{ Authorization: `Bearer ${connectionConfig.token}` }}
                                frigateCameras={displayCameras}
                            />
                        ) : null}
                    </View>
                )}
            </View>

            <Modal
                visible={showEnableCamerasModal}
                transparent
                animationType="fade"
                onRequestClose={() => setShowEnableCamerasModal(false)}
            >
                <View style={styles.enableModalOverlay}>
                    <View style={styles.enableModalCard}>
                        <Text style={styles.enableModalTitle}>Enable Cameras</Text>
                        {enableCamerasStep === 'request' ? (
                            <View style={{ alignItems: 'center', paddingVertical: 16 }}>
                                <ActivityIndicator color="#8947ca" />
                                <Text style={styles.enableModalHint}>Sending a code to your email…</Text>
                            </View>
                        ) : (
                            <>
                                <Text style={styles.enableModalHint}>
                                    Enter the 6-digit code we emailed you to turn cameras back on for everyone.
                                </Text>
                                <TextInput
                                    style={styles.enableModalInput}
                                    value={enableCamerasCode}
                                    onChangeText={setEnableCamerasCode}
                                    placeholder="000000"
                                    placeholderTextColor="rgba(255,255,255,0.3)"
                                    keyboardType="number-pad"
                                    maxLength={6}
                                    autoFocus
                                />
                            </>
                        )}
                        {!!enableCamerasError && <Text style={styles.enableModalError}>{enableCamerasError}</Text>}
                        <View style={styles.enableModalActions}>
                            <TouchableOpacity
                                style={[styles.enableModalBtn, styles.enableModalCancelBtn]}
                                onPress={() => setShowEnableCamerasModal(false)}
                                disabled={enableCamerasBusy}
                            >
                                <Text style={styles.enableModalCancelText}>Cancel</Text>
                            </TouchableOpacity>
                            {enableCamerasStep === 'code' && (
                                <TouchableOpacity
                                    style={[styles.enableModalBtn, styles.enableModalConfirmBtn]}
                                    onPress={submitEnableCamerasCode}
                                    disabled={enableCamerasBusy}
                                >
                                    {enableCamerasBusy ? (
                                        <ActivityIndicator size="small" color="#fff" />
                                    ) : (
                                        <Text style={styles.enableModalConfirmText}>Verify</Text>
                                    )}
                                </TouchableOpacity>
                            )}
                        </View>
                    </View>
                </View>
            </Modal>


            {/* ===== SETTINGS TAB — unmount when hidden (rarely visited, no state to preserve) ===== */}
            <View style={[{ flex: 1 }, activeTab !== 'settings' && { display: 'none' }]}>
                {activeTab === 'settings' ? <SettingsView
                    areas={filterRoomsForRole(getSelectedAreasForDashboard(registryAreas, badgeConfig), appRole, badgeConfig)}
                    registryAreas={registryAreas}
                    entities={entities}
                    registryDevices={registryDevices}
                    registryEntities={registryEntities}
                    showFamily={showFamily}
                    autoRoomVisit={autoRoomVisit}
                    autoRoomResume={autoRoomResume}
                    showPreferenceButton={showPreferenceButton}
                    adminUrl={connectionConfig.adminUrl}
                    userName={userName}
                    roleName={appRole?.roleName}
                    settingsAllowed={canShowScreen(allowedScreens, 'settings')}
                    onSettingChange={handleSettingChange}
                    onNetwork={handleNetworkPress}
                    onEditHome={handleEditHome}
                    onEntitiesChanged={refreshEntityRefs}
                /> : null}
            </View>
            </View>

            {isLandscape ? (
                <TabletSidebar activeTab={activeTab} onTabPress={handleTabPress} allowedTabs={allowedScreens} rolesLoading={rolesLoading} />
            ) : (
                <TabBar
                    activeTab={activeTab}
                    onTabPress={handleTabPress}
                    butlerActive={showButlerCall}
                    allowedTabs={allowedScreens}
                    rolesLoading={rolesLoading}
                />
            )}

            {activeTab === 'ai' ? (
                <View
                    style={[
                        StyleSheet.absoluteFill,
                        styles.butlerOverlay,
                        androidSidebarInset ? leadingEdge(androidSidebarInset) : null,
                    ]}
                    pointerEvents="auto"
                >
                    <BrainView
                        entities={entities}
                        callService={callService}
                        registryDevices={registryDevices}
                        registryEntities={registryEntities}
                        registryAreas={registryAreas}
                        onExit={handleAiExit}
                        onStartVoiceCall={handleVoiceAssistantPress}
                        haUrl={haHttpUrl}
                        haToken={connectionConfig.token}
                    />
                </View>
            ) : null}

            {roomSheetVisible && selectedRoom && (
                <RoomSheet
                    visible={roomSheetVisible}
                    onClose={() => {
                        setRoomSheetVisible(false);
                        setSelectedRoom(null);
                    }}
                    room={selectedRoom}
                    registryAreas={registryAreas}
                    registryDevices={registryDevices}
                    registryEntities={registryEntities}
                    allEntities={entities}
                    onToggle={callService}
                    lightMappings={lightMappings}
                    mediaMappings={mediaMappings}
                    adminUrl={connectionConfig.adminUrl}
                    haUrl={haHttpUrl}
                    haToken={connectionConfig.token}
                    showPreferenceButton={showPreferenceButton}
                    sensorMappings={sensorMappings}
                    visibilityRows={entityVisibility}
                    coverMappings={coverMappings}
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
                    badgeConfig={badgeConfig}
                    appRole={appRole}
                    onCameraPress={handleFrigateCameraPress}
                />
            )}

            {showFrigateModal && (
                <FrigateCameraModal
                    visible={showFrigateModal}
                    camera={selectedFrigateCamera}
                    service={frigateService.current}
                    onClose={() => setShowFrigateModal(false)}
                    cameraSensors={badgeConfig?.camera_sensors || {}}
                    haEntities={entities}
                    userId={userId}
                    userName={userName}
                />
            )}

        </View >
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    butlerOverlay: {
        zIndex: 10050,
        elevation: 10050,
        overflow: 'hidden',
        // A transparent elevated view does not receive taps on some Android
        // tablets, so the home screen underneath keeps the touches.
        backgroundColor: '#09091A',
    },
    background: {
        position: 'absolute',
        left: 0,
        right: 0,
        top: 0,
        height: '100%',
    },
    topShadow: {
        position: 'absolute',
        top: 42.82,
        width: 521.82,
        height: 462.37,
        alignSelf: 'center',
    },
    content: {
        paddingTop: 10,
        paddingHorizontal: 20,
        paddingBottom: 120, // Space for TabBar
    },
    divider: {
        height: 1,
        backgroundColor: 'rgba(255,255,255,0.1)',
        marginBottom: 15,
        marginTop: 5
    },
    sectionTitle: {
        color: 'white',
        fontSize: 24,
        fontFamily: CF.bold,
        marginBottom: 20,
    },
    cctvToggleRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingHorizontal: 20,
        marginBottom: 12,
        minHeight: 40,
        gap: 12,
    },
    cctvSectionTitle: {
        color: 'white',
        fontSize: 24,
        fontFamily: CF.bold,
        textAlign: 'left',
        flexShrink: 0,
        maxWidth: '100%',
    },
    cctvToggleWrap: {
        flexShrink: 0,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    hideCamerasBtn: {
        width: 32,
        height: 32,
        borderRadius: 16,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
    },
    camerasHiddenBox: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 40,
        paddingHorizontal: 16,
        gap: 6,
    },
    enableCamerasBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        backgroundColor: '#8947ca',
        paddingHorizontal: 20,
        paddingVertical: 12,
        borderRadius: 14,
        marginTop: 16,
    },
    enableCamerasBtnText: {
        color: '#fff',
        fontSize: 14,
        fontFamily: CF.semibold,
    },
    enableModalOverlay: {
        flex: 1,
        backgroundColor: 'rgba(0,0,0,0.55)',
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 24,
    },
    enableModalCard: {
        width: '100%',
        maxWidth: 340,
        backgroundColor: '#181826',
        borderRadius: 20,
        padding: 22,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    enableModalTitle: {
        color: '#fff',
        fontSize: 18,
        fontFamily: CF.bold,
        marginBottom: 10,
        textAlign: 'center',
    },
    enableModalHint: {
        color: 'rgba(255,255,255,0.5)',
        fontSize: 13,
        textAlign: 'center',
        lineHeight: 18,
        marginTop: 8,
    },
    enableModalInput: {
        marginTop: 16,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.15)',
        borderRadius: 12,
        paddingVertical: 12,
        color: '#fff',
        fontSize: 22,
        letterSpacing: 8,
        textAlign: 'center',
        fontFamily: CF.semibold,
    },
    enableModalError: {
        color: '#f87171',
        fontSize: 12.5,
        textAlign: 'center',
        marginTop: 10,
    },
    enableModalActions: {
        flexDirection: 'row',
        gap: 10,
        marginTop: 18,
    },
    enableModalBtn: {
        flex: 1,
        paddingVertical: 12,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    enableModalCancelBtn: {
        backgroundColor: 'rgba(255,255,255,0.06)',
    },
    enableModalCancelText: {
        color: 'rgba(255,255,255,0.6)',
        fontSize: 14,
        fontFamily: CF.medium,
    },
    enableModalConfirmBtn: {
        backgroundColor: '#8947ca',
    },
    enableModalConfirmText: {
        color: '#fff',
        fontSize: 14,
        fontFamily: CF.semibold,
    },
    cctvToggle: {
        flexDirection: 'row',
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderRadius: 22,
        padding: 3,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    cctvToggleBtn: {
        paddingHorizontal: 16,
        paddingVertical: 6,
        borderRadius: 18,
    },
    cctvToggleBtnActive: {
        backgroundColor: 'rgba(137,71,202,0.3)',
    },
    cctvToggleText: {
        color: 'rgba(255,255,255,0.4)',
        fontSize: 13,
        fontWeight: '500',
    },
    cctvToggleTextActive: {
        color: '#c49ef0',
    },
    cctvEmptyText: {
        color: 'rgba(255,255,255,0.7)',
        fontSize: 16,
        fontFamily: CF.medium,
        marginTop: 8,
    },
    cctvEmptyHint: {
        color: 'rgba(255,255,255,0.4)',
        fontSize: 13,
        marginTop: 6,
        lineHeight: 18,
    },
    centerContent: {
        alignItems: 'center',
        justifyContent: 'center',
    },
    sliderRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        marginBottom: 20,
        gap: 12
    },
    sliderContainer: {
        width: '48%',
        flexGrow: 1
    },
    statusCard: {
        height: 56,
        borderRadius: 28,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 10,
        shadowColor: "#000",
        shadowOffset: {
            width: 0,
            height: 2,
        },
        shadowOpacity: 0.25,
        shadowRadius: 3.84,
        elevation: 5,
    },
    statusText: {
        color: '#fff',
        fontWeight: 'bold',
        fontSize: 16
    }
});
