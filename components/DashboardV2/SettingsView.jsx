import { useState, useEffect, useMemo, memo, useSyncExternalStore } from 'react';
import { View, Text, TouchableOpacity, Pressable, StyleSheet, ScrollView, FlatList, TextInput, Alert, ActivityIndicator, Switch, Platform } from 'react-native';
import { Colors } from '../../constants/Colors';
import { Map as MapIcon, Layers, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, User, LogOut, Brain, Check, Save, Bell, Settings, Play, Wifi, Clock, BarChart2, ScrollText, Database, Activity, Smartphone, Heart, Sparkles, Monitor, LayoutGrid, Timer, Home, Users, ShieldCheck, UserRound, Languages, Search, PhoneCall } from 'lucide-react-native';
import { haEntityDisplayName } from '../../utils/haEntityName';
import { router } from 'expo-router';
import { AIService } from '../../services/ai';
import * as SecureStore from 'expo-secure-store';
import { authFetch } from '../../utils/authFetch';
import { unregisterPushTokenAsync } from '../../services/notifications';
import {
    logoutActiveAccount,
    listAccounts,
    removeAccount,
    getActiveAccountId,
    ensureAccountsMigrated,
} from '../../services/accounts';
import { HAService } from '../../services/ha';
import { beginHomeSession } from '../../utils/dashboardCache';
import { loadHaProfiles } from '../../utils/storage';
import { getWidgetSceneIds, setWidgetSceneIds, getWidgetIcons, setWidgetIcon, getWidgetShowNames, setWidgetShowNames, isWidgetControl, widgetControlLabel, WIDGET_ICON_CHOICES, MAX_WIDGET_CONTROLS } from '../../services/sceneWidget';
import SceneWidget from '../../modules/expo-scene-widget';
import MonitoredEntitiesModal from './MonitoredEntitiesModal';
import AlertEntitiesModal from './AlertEntitiesModal';
import MyPreferencesModal from './MyPreferencesModal';
import PreferencedEntitiesModal from './PreferencedEntitiesModal';
import { Heading, CF } from '../../utils/typography';
import useDeviceType from '../../hooks/useDeviceType';
import { buildDeviceAreaMap, resolveEntityAreaId } from '../../utils/roomHelpers';
import { getLanguage, subscribeLanguage } from '../../utils/languageStore';
import { setAppLanguage } from '../../utils/language';

function NoticeChip({ label, on, onPress }) {
    return (
        <TouchableOpacity
            style={[styles.noticeChip, on && styles.noticeChipOn]}
            onPress={onPress}
            activeOpacity={0.75}
        >
            <Text style={[styles.noticeChipText, on && styles.noticeChipTextOn]} numberOfLines={1}>{label}</Text>
        </TouchableOpacity>
    );
}

function NoticeRow({ name, detail, on, disabled, onChange }) {
    const title = String(name || '').replace(/\s+/g, ' ').trim();
    return (
        <View style={styles.noticeRow}>
            <View style={styles.noticeCopy}>
                <Text style={styles.noticeName} numberOfLines={1} ellipsizeMode="tail">{title}</Text>
                {!!detail && <Text style={styles.itemSub} numberOfLines={1} ellipsizeMode="tail">{detail}</Text>}
            </View>
            <Switch
                value={!!on}
                disabled={disabled}
                onValueChange={onChange}
                trackColor={{ false: 'rgba(255,255,255,0.15)', true: Colors.primary }}
                thumbColor="#fff"
            />
        </View>
    );
}

function capitalizeWords(str) {
    if (!str) return '';
    return str.replace(/\b\w/g, c => c.toUpperCase());
}

function LanguageSetting() {
    const language = useSyncExternalStore(subscribeLanguage, getLanguage, getLanguage);
    const choose = (next) => {
        if (next === language) return;
        setAppLanguage(next);
    };
    return (
        <View style={styles.listItem}>
            <View style={{ flex: 1 }}>
                <View style={styles.itemInfo}>
                    <View style={styles.iconContainer}>
                        <Languages size={20} color={Colors.text} />
                    </View>
                    <View style={{ flex: 1, paddingRight: 8 }}>
                        <Text style={styles.itemName}>Language</Text>
                        <Text style={styles.itemSub}>Arabic translates the app and names from Home Assistant.</Text>
                    </View>
                </View>
                <View style={styles.langChoices}>
                    {[
                        { id: 'en', label: 'English' },
                        { id: 'ar', label: 'العربية' },
                    ].map((option) => {
                        const selected = language === option.id;
                        return (
                            <TouchableOpacity
                                key={option.id}
                                style={[styles.langChoice, selected && styles.langChoiceOn]}
                                onPress={() => choose(option.id)}
                                activeOpacity={0.75}
                            >
                                <Text style={[styles.langChoiceText, selected && styles.langChoiceTextOn]}>
                                    {option.label}
                                </Text>
                            </TouchableOpacity>
                        );
                    })}
                </View>
            </View>
        </View>
    );
}

const NOTICE_PAGE = 10;

const ALERT_GROUPS = [
    { id: 'door', label: 'Doors' },
    { id: 'window', label: 'Windows' },
    { id: 'shutter', label: 'Shutters' },
    { id: 'garage', label: 'Garage' },
    { id: 'lock', label: 'Locks' },
    { id: 'occupancy', label: 'Occupancy' },
    { id: 'camera', label: 'Cameras' },
    { id: 'hazard', label: 'Smoke, gas, water' },
];

const NOTICE_GROUPS = [
    ...ALERT_GROUPS.filter((group) => group.id !== 'hazard'),
    { id: 'battery', label: 'Battery' },
    { id: 'power', label: 'Power' },
    { id: 'climate', label: 'Climate' },
    { id: 'light', label: 'Lights' },
    { id: 'switch', label: 'Switches' },
    { id: 'fan', label: 'Fans' },
    { id: 'media', label: 'Media' },
    { id: 'air', label: 'Air' },
    { id: 'curtain', label: 'Curtains' },
    { id: 'other', label: 'Other' },
];

const WIDGET_TYPE_FILTERS = [
    { id: 'all', label: 'All' },
    { id: 'scene', label: 'Scenes' },
    { id: 'light', label: 'Lights' },
    { id: 'cover', label: 'Garage' },
    { id: 'switch', label: 'Switches' },
    { id: 'lock', label: 'Locks' },
];

function widgetTypeId(entityId) {
    const domain = String(entityId || '').split('.')[0];
    if (domain === 'scene' || domain === 'script' || domain === 'automation') return 'scene';
    if (domain === 'light') return 'light';
    if (domain === 'cover') return 'cover';
    if (domain === 'switch' || domain === 'input_boolean' || domain === 'fan' || domain === 'button' || domain === 'input_button') return 'switch';
    if (domain === 'lock') return 'lock';
    return 'other';
}

function SettingsView({
    areas = [],
    /** Full HA area registry for labels (preferred over `areas` when present). */
    registryAreas = [],
    entities = [],
    registryDevices = [],
    registryEntities = [],
    onSettingChange,
    onNetwork,
    onEditHome,
    showFamily, // Prop from parent
    autoRoomVisit, // Prop from parent
    autoRoomResume, // Prop from parent
    showVoiceAssistant, // Prop from parent
    showPreferenceButton, // Prop from parent
    adminUrl, // From SecureStore profile
    userName = '',
    roleName = '',
    settingsAllowed = true,
    onEntitiesChanged, // Called after monitored-entity changes so dashboard refreshes refs
}) {
    const { isTablet } = useDeviceType();
    const [activeTab, setActiveTab] = useState('general');
    const [selectedArea, setSelectedArea] = useState(null);
    const [storedUserName, setStoredUserName] = useState('');
    const [loggingOut, setLoggingOut] = useState(false);
    const [isHaOwner, setIsHaOwner] = useState(false);
    const [settingsReady, setSettingsReady] = useState(false);

    // Saved accounts (multi-account switcher list) — shown on the Account tab
    // so any signed-in user can be logged out individually from this device.
    const [savedAccounts, setSavedAccounts] = useState([]);
    const [activeAccountId, setActiveAccountId] = useState(null);
    const [loadingAccounts, setLoadingAccounts] = useState(false);
    const [removingAccountId, setRemovingAccountId] = useState(null);
    const [monitoredEntities, setMonitoredEntities] = useState([]);
    const [entitiesLoading, setEntitiesLoading] = useState(false);
    const [noticeDevices, setNoticeDevices] = useState([]);
    const [noticeRules, setNoticeRules] = useState({ houseMode: false, hubOffline: false });
    const [noticeTab, setNoticeTab] = useState('alerts');
    const [noticeQuery, setNoticeQuery] = useState('');
    const [noticeRoom, setNoticeRoom] = useState('');
    const [noticeStatus, setNoticeStatus] = useState('all');
    const [noticeType, setNoticeType] = useState('all');
    const [noticePage, setNoticePage] = useState(0);
    const [noticeSaving, setNoticeSaving] = useState('');
    const [savingEntityId, setSavingEntityId] = useState(null);
    const [widgetChoices, setWidgetChoices] = useState([]);
    const [widgetSceneIds, setWidgetSceneIdsState] = useState(null);
    const [widgetScenesLoading, setWidgetScenesLoading] = useState(false);
    const [widgetQuery, setWidgetQuery] = useState('');
    const [widgetFilter, setWidgetFilter] = useState('all');
    const [widgetOpen, setWidgetOpen] = useState(false);
    const [widgetIcons, setWidgetIcons] = useState({});
    const [widgetShowNames, setWidgetShowNamesState] = useState(true);
    const [iconEditor, setIconEditor] = useState('');
    const [intercomOpen, setIntercomOpen] = useState(false);

    const loadSavedAccounts = async ({ silent } = {}) => {
        if (!silent) setLoadingAccounts(true);
        try {
            await ensureAccountsMigrated();
            const [list, id] = await Promise.all([listAccounts(), getActiveAccountId()]);
            setSavedAccounts(list);
            setActiveAccountId(id);
        } catch (e) {
            console.log('[Settings] Failed to load saved accounts:', e?.message || e);
        } finally {
            if (!silent) setLoadingAccounts(false);
        }
    };

    useEffect(() => {
        let cancelled = false;
        setSettingsReady(false);

        (async () => {
            try {
                const userPromise = (async () => {
                    if (userName) return userName;
                    try {
                        const json = await SecureStore.getItemAsync('logged_in_user');
                        if (!json) return '';
                        const user = JSON.parse(json);
                        const name = user?.name || '';
                        if (!cancelled && name) setStoredUserName(name);
                        return name;
                    } catch {
                        return '';
                    }
                })();

                const accountsPromise = loadSavedAccounts({ silent: true });

                const effectiveUser = (await userPromise) || userName;
                if (effectiveUser && adminUrl) {
                    try {
                        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
                        const res = await authFetch(`${base}api/auth/owner-status?username=${encodeURIComponent(effectiveUser)}`);
                        const data = await res.json().catch(() => ({}));
                        if (!cancelled) setIsHaOwner(!!data.isOwner);
                    } catch {
                        if (!cancelled) setIsHaOwner(false);
                    }
                } else if (!cancelled) {
                    setIsHaOwner(false);
                }

                await Promise.all([accountsPromise]);
            } finally {
                if (!cancelled) setSettingsReady(true);
            }
        })();

        return () => { cancelled = true; };
    }, [userName, adminUrl]);

    const displayName = capitalizeWords(userName || storedUserName) || 'User';

    const handleLogout = async () => {
        if (loggingOut) return;
        setLoggingOut(true);
        try {
            unregisterPushTokenAsync().catch(() => {});
            HAService.disconnectAll();
            const { nextAccount } = await logoutActiveAccount();
            if (nextAccount) {
                let profiles = [];
                try {
                    profiles = await loadHaProfiles();
                } catch {
                    profiles = [];
                }
                const profile = profiles.find((p) => p.id === nextAccount.profileId);
                await beginHomeSession({
                    profileId: nextAccount.profileId,
                    haUrl: nextAccount.haUrl || profile?.haUrl,
                    token: profile?.haToken,
                    adminUrl: profile?.adminUrl,
                    haUrlLive: profile?.haUrlLive,
                    haUrlLocal: profile?.haUrlLocal,
                    adminUrlLive: profile?.adminUrlLive || profile?.dashboardUrl,
                    adminUrlLocal: profile?.adminUrlLocal || profile?.dashboardUrlLocal,
                    clearCache: false,
                });
                router.replace({
                    pathname: '/dashboard-v2',
                    params: {
                        userName: nextAccount.name || '',
                        userId: nextAccount.userId || '',
                        switchKey: String(Date.now()),
                    },
                });
            } else {
                router.replace('/login');
            }
        } catch (e) {
            console.log('[Settings] Logout failed:', e?.message || e);
            router.replace('/login');
        } finally {
            setLoggingOut(false);
        }
    };

    const logoutButton = (
        <TouchableOpacity
            style={[styles.listItem, loggingOut && { opacity: 0.6 }]}
            disabled={loggingOut}
            onPress={handleLogout}
            activeOpacity={0.7}
        >
            <View style={styles.itemInfo}>
                <View style={[styles.iconContainer, styles.logoutIconWrap]}>
                    <LogOut size={18} color={Colors.error} />
                </View>
                <View>
                    <Text style={styles.logoutItemName}>{loggingOut ? 'Signing out…' : 'Log Out'}</Text>
                    <Text style={styles.itemSub}>Sign out of this account on this device</Text>
                </View>
            </View>
        </TouchableOpacity>
    );

    const handleRemoveAccount = (account) => {
        if (!account || removingAccountId) return;
        const isActive = account.id === activeAccountId;
        Alert.alert(
            'Log out this account?',
            `${capitalizeWords(account.name || account.username)} will be removed from this device.${isActive ? ' You are currently signed in as this user.' : ''}`,
            [
                { text: 'Cancel', style: 'cancel' },
                {
                    text: 'Log Out',
                    style: 'destructive',
                    onPress: async () => {
                        setRemovingAccountId(account.id);
                        try {
                            if (isActive) {
                                unregisterPushTokenAsync().catch(() => {});
                                HAService.disconnectAll();
                            }
                            const { nextAccount } = await removeAccount(account.id);
                            if (isActive) {
                                if (nextAccount) {
                                    let profiles = [];
                                    try {
                                        profiles = await loadHaProfiles();
                                    } catch {
                                        profiles = [];
                                    }
                                    const profile = profiles.find((p) => p.id === nextAccount.profileId);
                                    await beginHomeSession({
                                        profileId: nextAccount.profileId,
                                        haUrl: nextAccount.haUrl || profile?.haUrl,
                                        token: profile?.haToken,
                                        adminUrl: profile?.adminUrl,
                                        haUrlLive: profile?.haUrlLive,
                                        haUrlLocal: profile?.haUrlLocal,
                                        adminUrlLive: profile?.adminUrlLive || profile?.dashboardUrl,
                                        adminUrlLocal: profile?.adminUrlLocal || profile?.dashboardUrlLocal,
                                        clearCache: false,
                                    });
                                    router.replace({
                                        pathname: '/dashboard-v2',
                                        params: {
                                            userName: nextAccount.name || '',
                                            userId: nextAccount.userId || '',
                                            switchKey: String(Date.now()),
                                        },
                                    });
                                } else {
                                    router.replace('/login');
                                }
                            } else {
                                await loadSavedAccounts();
                            }
                        } catch (e) {
                            console.log('[Settings] Remove account failed:', e?.message || e);
                            Alert.alert('Error', 'Could not log out that account. Please try again.');
                        } finally {
                            setRemovingAccountId(null);
                        }
                    },
                },
            ],
        );
    };

    // Modals
    const [monitoredModalVisible, setMonitoredModalVisible] = useState(false);
    const [alertModalVisible, setAlertModalVisible] = useState(false);
    const [preferencesModalVisible, setPreferencesModalVisible] = useState(false);
    const [preferencedEntitiesModalVisible, setPreferencedEntitiesModalVisible] = useState(false);

    const DELAY_OPTIONS = [5, 10, 15, 20, 30, 45, 60];
    const [armedReminderMin, setArmedReminderMin] = useState(10);
    const [savingAlertKey, setSavingAlertKey] = useState('');

    // Intercom call recipients — mirrors the web admin "who can get the call"
    // picker so this can be managed from the app's Settings too.
    const [intercomLoading, setIntercomLoading] = useState(false);
    const [intercomSaving, setIntercomSaving] = useState(false);
    const [intercomConfigured, setIntercomConfigured] = useState(false);
    const [intercomRestricted, setIntercomRestricted] = useState(false);
    const [intercomRecipientIds, setIntercomRecipientIds] = useState([]);
    const [intercomPeople, setIntercomPeople] = useState([]);
    const [intercomQuery, setIntercomQuery] = useState('');
    const [intercomNote, setIntercomNote] = useState('');

    const loadIntercomRecipients = async () => {
        // Intercom disabled for now.
        return;
        if (!adminUrl) return;
        setIntercomLoading(true);
        setIntercomNote('');
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            const [peopleRes, recipRes] = await Promise.all([
                authFetch(`${base}api/users`, { cache: 'no-store' }),
                authFetch(`${base}api/intercom/recipients`, { cache: 'no-store' }),
            ]);
            const people = await peopleRes.json().catch(() => null);
            const recip = await recipRes.json().catch(() => null);
            setIntercomPeople(Array.isArray(people) ? people : []);
            if (!Array.isArray(people) || !people.length) {
                setIntercomNote(people?.error || 'No Home Assistant users found.');
            }
            if (recipRes.ok && recip?.configured) {
                setIntercomConfigured(true);
                setIntercomRestricted(!!recip.restricted);
                setIntercomRecipientIds(Array.isArray(recip.callUserIds) ? recip.callUserIds.map(String) : []);
            } else {
                setIntercomConfigured(false);
            }
        } catch {
            setIntercomConfigured(false);
            setIntercomNote('Could not load intercom recipients.');
        } finally {
            setIntercomLoading(false);
        }
    };

    // Intercom disabled for now so Settings does not poll the door-call APIs.
    // useEffect(() => {
    //     if (adminUrl) loadIntercomRecipients();
    // }, [adminUrl]);

    const saveIntercomRecipients = async (restricted, ids) => {
        // Intercom disabled for now.
        return;
        if (!adminUrl) return;
        setIntercomSaving(true);
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            await authFetch(`${base}api/intercom/recipients`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ restricted, callUserIds: ids }),
            });
        } catch {
            Alert.alert('Error', 'Could not save intercom recipients.');
        } finally {
            setIntercomSaving(false);
        }
    };

    const toggleIntercomRecipient = (person) => {
        const keys = [person.user_id, person.username].map((v) => String(v || '').trim()).filter(Boolean);
        if (!keys.length) return;
        const currentlyAll = !intercomRestricted;
        const base = currentlyAll
            ? intercomPeople.flatMap((row) => [row.user_id, row.username].map((v) => String(v || '').trim()).filter(Boolean))
            : intercomRecipientIds;
        const isOn = currentlyAll || keys.some((key) => intercomRecipientIds.some((id) => id.toLowerCase() === key.toLowerCase()));
        const next = new Set(base);
        if (isOn) {
            keys.forEach((key) => {
                for (const id of [...next]) {
                    if (id.toLowerCase() === key.toLowerCase()) next.delete(id);
                }
            });
        } else {
            keys.forEach((key) => next.add(key));
        }
        const nextIds = [...next];
        setIntercomRestricted(true);
        setIntercomRecipientIds(nextIds);
        saveIntercomRecipients(true, nextIds);
    };

    const resetIntercomToEveryone = () => {
        setIntercomRestricted(false);
        setIntercomRecipientIds([]);
        saveIntercomRecipients(false, []);
    };

    useEffect(() => {
        if (!adminUrl) return;
        const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
        authFetch(`${base}api/config`)
            .then(r => r.json())
            .then(cfg => {
                const minutes = (key, fallback) => {
                    const ms = Number(cfg?.[key]);
                    return ms > 0 ? Math.round(ms / 60000) : fallback;
                };
                setArmedReminderMin(minutes('alert_armed_reminder_ms', 10));
            })
            .catch(() => {});
    }, [adminUrl]);

    const saveAlertSetting = async (key, value, apply) => {
        if (!adminUrl) {
            Alert.alert('Error', 'Admin URL is not configured.');
            return;
        }
        apply(value);
        setSavingAlertKey(key);
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            const saveRes = await authFetch(`${base}api/config`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ [key]: value }),
            });
            const data = await saveRes.json();
            if (!saveRes.ok) throw new Error(data?.error || 'Failed to save');
        } catch (e) {
            Alert.alert('Error', e.message || 'Failed to save alert setting');
        } finally {
            setSavingAlertKey('');
        }
    };

    const renderDelay = (settingKey, current, setter) => (
        <View style={styles.reminderChips}>
            {DELAY_OPTIONS.map((m) => {
                const active = current === m;
                return (
                    <TouchableOpacity
                        key={m}
                        style={[styles.reminderChip, active && styles.reminderChipActive]}
                        onPress={() => saveAlertSetting(settingKey, m * 60 * 1000, () => setter(m))}
                        disabled={!!savingAlertKey}
                    >
                        <Text style={[styles.reminderChipText, active && styles.reminderChipTextActive]}>{m}m</Text>
                    </TouchableOpacity>
                );
            })}
        </View>
    );

    // Generic Toggle Handler (Persist + Notify Parent)
    const handleToggleSetting = async (key, val) => {
        // Map prop keys to SecureStore keys
        let storeKey = '';
        if (key === 'showFamily') storeKey = 'settings_show_family';
        if (key === 'autoRoomVisit') storeKey = 'settings_auto_room_visit';
        if (key === 'autoRoomResume') storeKey = 'settings_auto_room_resume';
        if (key === 'showVoiceAssistant') storeKey = 'settings_show_voice_assistant';
        if (key === 'showPreferenceButton') storeKey = 'settings_show_preference_button';

        if (storeKey) {
            await SecureStore.setItemAsync(storeKey, val.toString());
        }

        if (onSettingChange) onSettingChange(key, val);
    };

    // AI Config State
    const [openAIKey, setOpenAIKey] = useState('');
    const [anthropicKey, setAnthropicKey] = useState('');
    const [geminiKey, setGeminiKey] = useState('');
    const [activeModel, setActiveModel] = useState('openai');
    const [loadingKeys, setLoadingKeys] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (activeTab !== 'general' || !adminUrl || Platform.OS === 'android') return undefined;
        let cancelled = false;
        const loadWidgetScenes = async () => {
            setWidgetScenesLoading(true);
            try {
                const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
                const [statesRes, quickRes, saved, icons, showNames] = await Promise.all([
                    authFetch(`${base}api/states?t=${Date.now()}`),
                    authFetch(`${base}api/quick-scenes?t=${Date.now()}`),
                    getWidgetSceneIds(),
                    getWidgetIcons(),
                    getWidgetShowNames(),
                ]);
                const states = await statesRes.json().catch(() => null);
                const quick = await quickRes.json().catch(() => null);
                if (cancelled) return;
                const rows = (Array.isArray(states) ? states : [])
                    .filter((entity) => isWidgetControl(entity?.entity_id))
                    .map((entity) => ({
                        entity_id: String(entity.entity_id),
                        name: entity?.attributes?.friendly_name || entity.entity_id,
                    }))
                    .sort((a, b) => a.name.localeCompare(b.name));
                const quickIds = (Array.isArray(quick) ? quick : [])
                    .map((scene) => String(scene?.entity_id || ''))
                    .filter(Boolean)
                    .slice(0, MAX_WIDGET_CONTROLS);
                const selected = Array.isArray(saved) ? saved.slice(0, MAX_WIDGET_CONTROLS) : quickIds;
                setWidgetChoices(rows);
                setWidgetSceneIdsState(selected);
                setWidgetIcons(icons || {});
                setWidgetShowNamesState(showNames);
                if (saved == null) {
                    setWidgetSceneIds(selected).catch(() => {});
                }
            } catch (e) {
                console.log('[Settings] Failed to load widget scenes:', e?.message || e);
            } finally {
                if (!cancelled) setWidgetScenesLoading(false);
            }
        };
        loadWidgetScenes();
        return () => { cancelled = true; };
    }, [activeTab, adminUrl]);

    const widgetRoomByEntity = useMemo(() => {
        const areaName = new Map();
        const areaSource = registryAreas.length ? registryAreas : areas;
        for (const area of areaSource) {
            const id = area?.area_id;
            const name = String(area?.name || '').trim();
            if (id && name) areaName.set(id, name);
        }
        const deviceArea = buildDeviceAreaMap(registryDevices);
        const rooms = new Map();
        for (const row of registryEntities) {
            if (!row?.entity_id) continue;
            const areaId = resolveEntityAreaId(row, deviceArea);
            const name = areaId ? areaName.get(areaId) : '';
            if (name) rooms.set(row.entity_id, name);
        }
        return rooms;
    }, [areas, registryAreas, registryDevices, registryEntities]);

    const saveWidgetSelection = (next) => {
        const capped = next.slice(0, MAX_WIDGET_CONTROLS);
        setWidgetSceneIdsState(capped);
        setWidgetSceneIds(capped).catch(() => {
            setWidgetSceneIdsState(widgetSceneIds);
            Alert.alert('Could not update', 'The widget scenes were not saved.');
        });
    };

    const addWidgetControl = (entityId) => {
        const current = Array.isArray(widgetSceneIds) ? widgetSceneIds : [];
        if (current.includes(entityId)) return;
        if (current.length >= MAX_WIDGET_CONTROLS) {
            Alert.alert('Four controls', 'Remove one before adding another. The widget holds 4.');
            return;
        }
        saveWidgetSelection([...current, entityId]);
    };

    const removeWidgetControl = (entityId) => {
        const current = Array.isArray(widgetSceneIds) ? widgetSceneIds : [];
        saveWidgetSelection(current.filter((id) => id !== entityId));
    };

    const chooseWidgetIcon = (entityId, icon) => {
        setWidgetIcons((prev) => {
            const next = { ...prev };
            if (!icon) delete next[entityId];
            else next[entityId] = icon;
            return next;
        });
        setWidgetIcon(entityId, icon).catch(() => {});
        setIconEditor('');
    };

    const saveWidgetShowNames = (show) => {
        setWidgetShowNamesState(show);
        setWidgetShowNames(show).catch(() => {
            setWidgetShowNamesState(!show);
        });
    };

    const pickWidgetPhoto = async (entityId) => {
        let ImagePicker;
        try {
            ImagePicker = require('expo-image-picker');
        } catch {
            Alert.alert('Your own icon', 'Choosing a picture needs the next app update. You can still pick Garage, Light, or another icon below.');
            return;
        }
        const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
        if (!perm.granted) {
            Alert.alert('Photos', 'Allow photo access to use your own icon.');
            return;
        }
        const result = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            allowsEditing: true,
            aspect: [1, 1],
            quality: 0.4,
            base64: true,
        });
        if (result.canceled || !result.assets?.[0]?.base64) return;
        const token = SceneWidget.saveWidgetIcon(entityId, result.assets[0].base64);
        if (!token) {
            Alert.alert('Could not save', 'That picture was not saved for the widget.');
            return;
        }
        chooseWidgetIcon(entityId, token);
    };

    const moveWidgetScene = (entityId, direction) => {
        const current = Array.isArray(widgetSceneIds) ? [...widgetSceneIds] : [];
        const index = current.indexOf(entityId);
        const target = index + direction;
        if (index < 0 || target < 0 || target >= current.length) return;
        const [item] = current.splice(index, 1);
        current.splice(target, 0, item);
        saveWidgetSelection(current);
    };

    useEffect(() => {
        if (activeTab !== 'notifications' || !adminUrl) return undefined;
        let cancelled = false;
        const load = async () => {
            setEntitiesLoading(true);
            try {
                const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
                const res = await authFetch(`${base}api/notifications/settings?t=${Date.now()}`);
                const data = await res.json();
                if (!cancelled && data.success) {
                    setNoticeDevices(Array.isArray(data.devices) ? data.devices : []);
                    setNoticeRules(data.rules || { houseMode: false, hubOffline: false });
                }
            } catch (e) {
                console.log('[Settings] Failed to load entities:', e?.message || e);
            } finally {
                if (!cancelled) setEntitiesLoading(false);
            }
        };
        load();
        return () => { cancelled = true; };
    }, [activeTab, adminUrl]);

    const quietAlerts = useMemo(() => {
        const now = Date.now();
        const deviceById = new Map((registryDevices || []).map((device) => [device.id, device]));
        const registryById = new Map((registryEntities || []).map((row) => [row.entity_id, row]));
        const stateById = new Map((entities || []).map((item) => [item.entity_id, item]));
        return monitoredEntities
            .filter((row) => {
                const until = Number(row.ignoreUntil || 0);
                const ignored = row.ignored === 1 || row.ignored === true;
                return ignored || until > now;
            })
            .map((row) => {
                const id = row.entity_id;
                const reg = registryById.get(id);
                const device = reg?.device_id ? deviceById.get(reg.device_id) : null;
                const name = haEntityDisplayName({
                    entityId: id,
                    state: stateById.get(id),
                    registryEntity: reg,
                    device,
                });
                const until = Number(row.ignoreUntil || 0);
                let untilLabel = 'until you turn it back on';
                if (until > now) {
                    const days = Math.max(1, Math.ceil((until - now) / 86_400_000));
                    untilLabel = days <= 1 ? 'for a day' : days <= 7 ? 'for a week' : 'for a month';
                }
                return { entity_id: id, name, untilLabel };
            })
            .sort((a, b) => a.name.localeCompare(b.name));
    }, [entities, monitoredEntities, registryEntities, registryDevices]);

    const resumeAlert = async (entityId) => {
        if (!adminUrl || !entityId || savingEntityId) return;
        const previous = monitoredEntities;
        setSavingEntityId(entityId);
        setMonitoredEntities((prev) => prev.map((item) => (
            item.entity_id === entityId ? { ...item, ignored: 0, ignoreUntil: null } : item
        )));
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            const res = await authFetch(`${base}api/monitor`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ entity_id: entityId, ignoreFor: 'clear' }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) throw new Error(data.error || 'Update failed');
            onEntitiesChanged?.();
        } catch (e) {
            setMonitoredEntities(previous);
            Alert.alert('Could not update', e?.message || 'Try again.');
        } finally {
            setSavingEntityId(null);
        }
    };

    useEffect(() => {
        if (activeTab === 'ai') {
            loadAIConfig();
        }
    }, [activeTab]);

    const loadAIConfig = async () => {
        setLoadingKeys(true);
        const gh = await AIService.getKey('openai');
        const ah = await AIService.getKey('anthropic');
        const gm = await AIService.getKey('gemini');
        const am = await AIService.getActiveModel();

        if (gh) setOpenAIKey(gh);
        if (ah) setAnthropicKey(ah);
        if (gm) setGeminiKey(gm);
        setActiveModel(am);
        setLoadingKeys(false);
    };

    const handleSaveAIConfig = async () => {
        setSaving(true);
        try {
            if (openAIKey) await AIService.saveKey('openai', openAIKey);
            if (anthropicKey) await AIService.saveKey('anthropic', anthropicKey);
            if (geminiKey) await AIService.saveKey('gemini', geminiKey);
            await AIService.setActiveModel(activeModel);
            Alert.alert('Success', 'AI Configuration Saved');
        } catch (error) {
            Alert.alert('Error', 'Failed to save configuration');
        } finally {
            setSaving(false);
        }
    };

    const handleTestKey = async (provider, key) => {
        if (!key) {
            Alert.alert('Validation Error', 'Please enter a key first');
            return;
        }

        const loadingAlert = Alert.alert('Testing...', 'Validating API Key...', [], { cancelable: false });

        try {
            await AIService.testKey(provider, key);
            Alert.alert('Success', `Valid ${provider} API Key!`);
        } catch (error) {
            Alert.alert('Failed', `Invalid Key: ${error.message}`);
        }
    };

    const areaStats = useMemo(() => {
        const deviceAreaById = new Map();
        for (const device of registryDevices) {
            if (device?.id && device.area_id) deviceAreaById.set(device.id, device.area_id);
        }
        const byArea = new Map();
        for (const entry of registryEntities) {
            const areasForEntry = new Set();
            if (entry?.area_id) areasForEntry.add(entry.area_id);
            const deviceArea = entry?.device_id ? deviceAreaById.get(entry.device_id) : null;
            if (deviceArea) areasForEntry.add(deviceArea);
            for (const areaId of areasForEntry) {
                const list = byArea.get(areaId);
                if (list) list.push(entry);
                else byArea.set(areaId, [entry]);
            }
        }
        return areas.map((area) => {
            const devices = byArea.get(area.area_id) || [];
            return {
                ...area,
                totalDevices: devices.length,
                devices,
            };
        }).sort((a, b) => a.name.localeCompare(b.name));
    }, [areas, registryDevices, registryEntities]);

    const renderAreaList = () => (
        <ScrollView contentContainerStyle={styles.listContent}>
            {areaStats.map((area) => (
                <TouchableOpacity
                    key={area.area_id}
                    style={styles.listItem}
                    onPress={() => setSelectedArea(area)}
                >
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <MapIcon size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>{area.name}</Text>
                            <Text style={styles.itemSub}>{area.totalDevices} devices</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>
            ))}
        </ScrollView>
    );

    const renderAreaDetails = () => {
        if (!selectedArea) return null;

        const stateById = new Map();
        for (const entity of entities) {
            if (entity?.entity_id) stateById.set(entity.entity_id, entity);
        }
        const areaDevices = selectedArea.devices.map(reg => {
            const stateObj = stateById.get(reg.entity_id);
            return {
                ...reg,
                stateObj: stateObj || { state: 'unknown' },
                displayName: reg.name || reg.original_name || reg.entity_id
            };
        });

        return (
            <View style={{ flex: 1 }}>
                <TouchableOpacity onPress={() => setSelectedArea(null)} style={styles.backBtn}>
                    <Text style={styles.backText}>← Back to Areas</Text>
                </TouchableOpacity>
                <Text style={styles.detailTitle}>{selectedArea.name} Devices</Text>
                <ScrollView contentContainerStyle={styles.listContent}>
                    {areaDevices.length === 0 ? (
                        <Text style={styles.emptyText}>No active devices found.</Text>
                    ) : (
                        areaDevices.map((device) => (
                            <View key={device.entity_id} style={styles.deviceItem}>
                                <View style={styles.deviceInfo}>
                                    <Text style={styles.deviceName}>{device.name || device.original_name || device.entity_id}</Text>
                                    <Text style={styles.deviceEntity}>{device.entity_id}</Text>
                                </View>
                                <Text style={styles.deviceState}>{device.stateObj?.state}</Text>
                            </View>
                        ))
                    )}
                </ScrollView>
            </View>
        );
    };

    const renderEntitiesList = () => (
        <FlatList
            data={entities}
            keyExtractor={item => item.entity_id}
            renderItem={({ item }) => (
                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Layers size={20} color={Colors.textDim} />
                        </View>
                        <View>
                            <Text style={styles.itemName} numberOfLines={1}>{item.attributes.friendly_name || item.entity_id}</Text>
                            <Text style={styles.itemSub}>{item.entity_id}</Text>
                        </View>
                    </View>
                    <Text style={styles.stateText}>{item.state}</Text>
                </View>
            )}
            contentContainerStyle={styles.listContent}
        />
    );

    const renderAIConfig = () => {
        if (loadingKeys) {
            return (
                <View style={styles.centered}>
                    <ActivityIndicator size="large" color={Colors.primary} />
                </View>
            );
        }

        return (
            <ScrollView contentContainerStyle={styles.listContent}>
                <View style={styles.section}>
                    <Text style={styles.sectionHeader}>Active Model</Text>
                    <View style={styles.modelSelector}>
                        {['openai', 'anthropic', 'gemini'].map(model => (
                            <TouchableOpacity
                                key={model}
                                style={[styles.modelOption, activeModel === model && styles.activeModelOption]}
                                onPress={() => setActiveModel(model)}
                            >
                                <Text style={[styles.modelText, activeModel === model && styles.activeModelText]}>
                                    {model.charAt(0).toUpperCase() + model.slice(1)}
                                </Text>
                                {activeModel === model && <Check size={16} color="#fff" />}
                            </TouchableOpacity>
                        ))}
                    </View>
                </View>

                <View style={styles.section}>
                    <Text style={styles.sectionHeader}>API Keys</Text>

                    <View style={styles.inputContainer}>
                        <Text style={styles.inputLabel}>OpenAI API Key</Text>
                        <View style={styles.inputRow}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="sk-..."
                                placeholderTextColor="rgba(255,255,255,0.3)"
                                value={openAIKey}
                                onChangeText={setOpenAIKey}
                                secureTextEntry
                            />
                            <TouchableOpacity
                                style={styles.testBtn}
                                onPress={() => handleTestKey('openai', openAIKey)}
                            >
                                <Text style={styles.testBtnText}>Test</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    <View style={styles.inputContainer}>
                        <Text style={styles.inputLabel}>Anthropic API Key</Text>
                        <View style={styles.inputRow}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="sk-ant-..."
                                placeholderTextColor="rgba(255,255,255,0.3)"
                                value={anthropicKey}
                                onChangeText={setAnthropicKey}
                                secureTextEntry
                            />
                            <TouchableOpacity
                                style={styles.testBtn}
                                onPress={() => handleTestKey('anthropic', anthropicKey)}
                            >
                                <Text style={styles.testBtnText}>Test</Text>
                            </TouchableOpacity>
                        </View>
                    </View>

                    <View style={styles.inputContainer}>
                        <Text style={styles.inputLabel}>Google Gemini API Key</Text>
                        <View style={styles.inputRow}>
                            <TextInput
                                style={[styles.input, { flex: 1 }]}
                                placeholder="AIza..."
                                placeholderTextColor="rgba(255,255,255,0.3)"
                                value={geminiKey}
                                onChangeText={setGeminiKey}
                                secureTextEntry
                            />
                            <TouchableOpacity
                                style={styles.testBtn}
                                onPress={() => handleTestKey('gemini', geminiKey)}
                            >
                                <Text style={styles.testBtnText}>Test</Text>
                            </TouchableOpacity>
                        </View>
                    </View>
                </View>

                <TouchableOpacity
                    style={styles.saveBtn}
                    onPress={handleSaveAIConfig}
                    disabled={saving}
                >
                    {saving ? (
                        <ActivityIndicator color="#fff" />
                    ) : (
                        <>
                            <Save size={20} color="#fff" />
                            <Text style={styles.saveBtnText}>Save Configuration</Text>
                        </>
                    )}
                </TouchableOpacity>
            </ScrollView>
        );
    };



    const renderGeneralSettings = () => (
        <ScrollView
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            keyboardDismissMode="on-drag"
            nestedScrollEnabled
        >
            <View style={styles.section}>
                <Text style={styles.sectionHeader}>Display</Text>
                <LanguageSetting />

                {/* Show Active Users Toggle */}
                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Users size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Show Active Users</Text>
                            <Text style={styles.itemSub}>Show active users icon & count on Home</Text>
                        </View>
                    </View>
                    <Switch
                        value={showFamily}
                        onValueChange={(val) => handleToggleSetting('showFamily', val)}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={showFamily ? '#fff' : '#f4f3f4'}
                    />
                </View>

                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <MapIcon size={20} color={Colors.text} />
                        </View>
                        <View style={{ flex: 1, paddingRight: 8 }}>
                            <Text style={styles.itemName}>Open room automatically</Text>
                            <Text style={styles.itemSub}>Open the room when radar sees you in a specific room</Text>
                        </View>
                    </View>
                    <Switch
                        value={!!autoRoomVisit && !!autoRoomResume}
                        onValueChange={(val) => {
                            handleToggleSetting('autoRoomVisit', val);
                            handleToggleSetting('autoRoomResume', val);
                        }}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={(autoRoomVisit && autoRoomResume) ? '#fff' : '#f4f3f4'}
                    />
                </View>

                {/* Automations, Voice Assistant and
                    Show Preference Button are not used right now — re-enable by
                    uncommenting this block.
                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <MapIcon size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Auto-Room (On Visit)</Text>
                            <Text style={styles.itemSub}>Open room sheet when location changes</Text>
                        </View>
                    </View>
                    <Switch
                        value={autoRoomVisit}
                        onValueChange={(val) => handleToggleSetting('autoRoomVisit', val)}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={autoRoomVisit ? '#fff' : '#f4f3f4'}
                    />
                </View>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/automations')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Play size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Automations</Text>
                            <Text style={styles.itemSub}>Manage home automations</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Smartphone size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Auto-Room (Resume)</Text>
                            <Text style={styles.itemSub}>Check location when opening app</Text>
                        </View>
                    </View>
                    <Switch
                        value={autoRoomResume}
                        onValueChange={(val) => handleToggleSetting('autoRoomResume', val)}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={autoRoomResume ? '#fff' : '#f4f3f4'}
                    />
                </View>

                {isTablet && (
                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Sparkles size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Voice Assistant</Text>
                            <Text style={styles.itemSub}>Center voice widget on tablet. Phone uses the Butler tab.</Text>
                        </View>
                    </View>
                    <Switch
                        value={showVoiceAssistant}
                        onValueChange={(val) => handleToggleSetting('showVoiceAssistant', val)}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={showVoiceAssistant ? '#fff' : '#f4f3f4'}
                    />
                </View>
                )}

                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Heart size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Show Preference Button</Text>
                            <Text style={styles.itemSub}>Show activate preferences in room view</Text>
                        </View>
                    </View>
                    <Switch
                        value={showPreferenceButton}
                        onValueChange={(val) => handleToggleSetting('showPreferenceButton', val)}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={showPreferenceButton ? '#fff' : '#f4f3f4'}
                    />
                </View>
                */}
            </View>

            {Platform.OS !== 'android' ? <View style={styles.section}>
                <TouchableOpacity
                    style={styles.collapseHeader}
                    onPress={() => setWidgetOpen((open) => !open)}
                    activeOpacity={0.7}
                >
                    <Text style={[styles.sectionHeader, styles.collapseTitle]}>Widget</Text>
                    {widgetOpen ? (
                        <ChevronUp size={18} color={Colors.textDim} />
                    ) : (
                        <ChevronDown size={18} color={Colors.textDim} />
                    )}
                </TouchableOpacity>
                {widgetOpen ? (
                <View>
                <Text style={styles.widgetHint}>
                    Add up to 4. On the Lock Screen, add Control 1 and Control 2 as the circle. On the Home Screen, add Primewave Scene. A light that is on is a blue tile. A light that is off is a dark tile. Icon and name puts the name under the icon. Icon only leaves the icon by itself.
                </Text>
                <View style={styles.widgetFilters}>
                    <TouchableOpacity
                        style={[styles.widgetFilter, widgetShowNames && styles.widgetFilterOn]}
                        onPress={() => saveWidgetShowNames(true)}
                    >
                        <Text style={[styles.widgetFilterText, widgetShowNames && styles.widgetFilterTextOn]}>Icon and name</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.widgetFilter, !widgetShowNames && styles.widgetFilterOn]}
                        onPress={() => saveWidgetShowNames(false)}
                    >
                        <Text style={[styles.widgetFilterText, !widgetShowNames && styles.widgetFilterTextOn]}>Icon only</Text>
                    </TouchableOpacity>
                </View>
                {widgetScenesLoading ? (
                    <ActivityIndicator color={Colors.primary} style={{ marginVertical: 16 }} />
                ) : widgetChoices.length === 0 ? (
                    <Text style={styles.widgetHint}>Nothing to add yet.</Text>
                ) : (
                    <>
                    <Text style={styles.widgetCount}>
                        {(Array.isArray(widgetSceneIds) ? widgetSceneIds.length : 0)} of {MAX_WIDGET_CONTROLS} added
                    </Text>
                    {(Array.isArray(widgetSceneIds) ? widgetSceneIds : []).length === 0 ? (
                        <Text style={styles.widgetHint}>None yet. Search below and tap Add.</Text>
                    ) : (
                        <View style={styles.widgetSelected}>
                            {(Array.isArray(widgetSceneIds) ? widgetSceneIds : []).map((entityId, order, selectedIds) => {
                                const scene = widgetChoices.find((item) => item.entity_id === entityId) || { entity_id: entityId, name: entityId };
                                const iconValue = widgetIcons[entityId] || '';
                                const iconLabel = iconValue.startsWith('file:')
                                    ? 'Your icon'
                                    : (WIDGET_ICON_CHOICES.find((choice) => choice.id === iconValue)?.label || 'Auto');
                                const editing = iconEditor === entityId;
                                return (
                                    <View key={entityId}>
                                    <View style={[styles.widgetRow, order === selectedIds.length - 1 && styles.widgetRowLast]}>
                                        <View style={styles.widgetRowText}>
                                            <Text style={styles.widgetName} numberOfLines={1}>{scene.name}</Text>
                                            <Text style={styles.itemSub} numberOfLines={1}>{widgetControlLabel(scene.entity_id)} · {iconLabel}</Text>
                                        </View>
                                        <View style={styles.widgetActions}>
                                            <TouchableOpacity onPress={() => setIconEditor(editing ? '' : entityId)} hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}>
                                                <Text style={styles.widgetAdd}>Icon</Text>
                                            </TouchableOpacity>
                                            <View style={styles.widgetOrder}>
                                                <TouchableOpacity
                                                    onPress={() => moveWidgetScene(entityId, -1)}
                                                    disabled={order === 0}
                                                    hitSlop={{ top: 10, bottom: 10, left: 8, right: 6 }}
                                                >
                                                    <ChevronUp size={18} color={order === 0 ? 'rgba(255,255,255,0.2)' : Colors.textDim} />
                                                </TouchableOpacity>
                                                <TouchableOpacity
                                                    onPress={() => moveWidgetScene(entityId, 1)}
                                                    disabled={order === selectedIds.length - 1}
                                                    hitSlop={{ top: 10, bottom: 10, left: 6, right: 8 }}
                                                >
                                                    <ChevronDown size={18} color={order === selectedIds.length - 1 ? 'rgba(255,255,255,0.2)' : Colors.textDim} />
                                                </TouchableOpacity>
                                            </View>
                                            <TouchableOpacity onPress={() => removeWidgetControl(entityId)} hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}>
                                                <Text style={styles.widgetRemove}>Remove</Text>
                                            </TouchableOpacity>
                                        </View>
                                    </View>
                                    {editing ? (
                                        <View style={styles.widgetIconGrid}>
                                            {WIDGET_ICON_CHOICES.map((choice) => {
                                                const selected = choice.id ? iconValue === choice.id : !iconValue;
                                                return (
                                                    <TouchableOpacity
                                                        key={choice.label}
                                                        style={[styles.widgetFilter, selected && styles.widgetFilterOn]}
                                                        onPress={() => chooseWidgetIcon(entityId, choice.id)}
                                                    >
                                                        <Text style={[styles.widgetFilterText, selected && styles.widgetFilterTextOn]}>{choice.label}</Text>
                                                    </TouchableOpacity>
                                                );
                                            })}
                                            <TouchableOpacity
                                                style={[styles.widgetFilter, iconValue.startsWith('file:') && styles.widgetFilterOn]}
                                                onPress={() => pickWidgetPhoto(entityId)}
                                            >
                                                <Text style={[styles.widgetFilterText, iconValue.startsWith('file:') && styles.widgetFilterTextOn]}>My picture</Text>
                                            </TouchableOpacity>
                                        </View>
                                    ) : null}
                                    </View>
                                );
                            })}
                        </View>
                    )}
                    <TextInput
                        style={styles.entitySearch}
                        placeholder="Search a light, garage, or scene"
                        placeholderTextColor={Colors.textDim}
                        value={widgetQuery}
                        onChangeText={setWidgetQuery}
                        autoCapitalize="none"
                        autoCorrect={false}
                    />
                    <View style={styles.widgetFilters}>
                        {WIDGET_TYPE_FILTERS.map((filter) => {
                            const selected = widgetFilter === filter.id;
                            return (
                                <TouchableOpacity
                                    key={filter.id}
                                    style={[styles.widgetFilter, selected && styles.widgetFilterOn]}
                                    onPress={() => setWidgetFilter(filter.id)}
                                >
                                    <Text style={[styles.widgetFilterText, selected && styles.widgetFilterTextOn]}>{filter.label}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                    {(() => {
                        const selectedIds = Array.isArray(widgetSceneIds) ? widgetSceneIds : [];
                        const query = widgetQuery.trim().toLowerCase();
                        if (widgetFilter === 'all' && !query) {
                            return <Text style={styles.widgetHint}>Type a name, or choose Scenes, Lights, or Garage.</Text>;
                        }
                        const rows = widgetChoices.filter((scene) => {
                            if (selectedIds.includes(scene.entity_id)) return false;
                            if (widgetFilter !== 'all' && widgetTypeId(scene.entity_id) !== widgetFilter) return false;
                            if (!query) return true;
                            const room = widgetRoomByEntity.get(scene.entity_id) || '';
                            return scene.name.toLowerCase().includes(query)
                                || scene.entity_id.toLowerCase().includes(query)
                                || room.toLowerCase().includes(query)
                                || widgetControlLabel(scene.entity_id).toLowerCase().includes(query);
                        }).slice(0, 40);
                        if (rows.length === 0) {
                            return <Text style={styles.widgetHint}>Nothing matches that search.</Text>;
                        }
                        return (
                            <ScrollView
                                style={styles.widgetResultList}
                                contentContainerStyle={styles.widgetResultContent}
                                nestedScrollEnabled
                                keyboardShouldPersistTaps="handled"
                                showsVerticalScrollIndicator
                            >
                                {rows.map((scene) => {
                                    const room = widgetRoomByEntity.get(scene.entity_id) || '';
                                    return (
                                    <View key={scene.entity_id} style={styles.widgetRow}>
                                        <View style={styles.widgetRowText}>
                                            <Text style={styles.itemName} numberOfLines={1}>{scene.name}</Text>
                                            <Text style={styles.widgetEntity} numberOfLines={1}>
                                                {scene.entity_id}{room ? ` · ${room}` : ''}
                                            </Text>
                                        </View>
                                        <TouchableOpacity onPress={() => addWidgetControl(scene.entity_id)} hitSlop={{ top: 10, bottom: 10, left: 8, right: 8 }}>
                                            <Text style={styles.widgetAdd}>Add</Text>
                                        </TouchableOpacity>
                                    </View>
                                    );
                                })}
                            </ScrollView>
                        );
                    })()}
                    </>
                )}
                </View>
                ) : null}
            </View> : null}

            {false && intercomConfigured ? (
            <View style={styles.section}>
                <TouchableOpacity
                    style={styles.collapseHeader}
                    onPress={() => setIntercomOpen((open) => !open)}
                    activeOpacity={0.7}
                >
                    <Text style={[styles.sectionHeader, styles.collapseTitle]}>Intercom</Text>
                    {intercomOpen ? (
                        <ChevronUp size={18} color={Colors.textDim} />
                    ) : (
                        <ChevronDown size={18} color={Colors.textDim} />
                    )}
                </TouchableOpacity>
                {intercomOpen ? (
                <>
                <View style={styles.listItem}>
                        <View style={[styles.itemInfo, { flex: 1 }]}>
                            <View style={styles.iconContainer}>
                                <PhoneCall size={20} color={Colors.text} />
                            </View>
                            <View style={{ flex: 1 }}>
                                <Text style={styles.itemName}>Intercom Call Recipients</Text>
                                <Text style={styles.itemSub}>
                                    {intercomRestricted
                                        ? 'Only the people switched on receive the door call.'
                                        : 'Everyone receives the door call. Switch someone off to restrict it.'}
                                </Text>

                                {intercomLoading ? (
                                    <ActivityIndicator size="small" color={Colors.primary} style={{ marginTop: 12 }} />
                                ) : !intercomConfigured ? (
                                    <Text style={[styles.itemSub, { marginTop: 8 }]}>
                                        Intercom is not configured on this house yet.
                                    </Text>
                                ) : (
                                    <>
                                        {intercomNote ? (
                                            <Text style={[styles.itemSub, { marginTop: 8, color: '#f59e0b' }]}>{intercomNote}</Text>
                                        ) : null}
                                        {intercomRestricted ? (
                                            <TouchableOpacity onPress={resetIntercomToEveryone} style={{ marginTop: 8, marginBottom: 4 }}>
                                                <Text style={{ color: Colors.primary, fontSize: 12, fontWeight: '700' }}>
                                                    Reset — let everyone receive the call
                                                </Text>
                                            </TouchableOpacity>
                                        ) : null}
                                        <TextInput
                                            style={[styles.entitySearch, { marginTop: 10 }]}
                                            placeholder="Search people"
                                            placeholderTextColor={Colors.textDim}
                                            value={intercomQuery}
                                            onChangeText={setIntercomQuery}
                                            autoCapitalize="none"
                                            autoCorrect={false}
                                        />
                                        <ScrollView style={styles.intercomPeopleList} nestedScrollEnabled keyboardShouldPersistTaps="handled">
                                            {(() => {
                                                const query = intercomQuery.trim().toLowerCase();
                                                const seen = new Set();
                                                const people = intercomPeople.filter((person) => {
                                                    const id = String(person.user_id || person.username || person.id || '').toLowerCase();
                                                    if (!id || seen.has(id)) return false;
                                                    seen.add(id);
                                                    if (!query) return true;
                                                    const hay = `${person.name || ''} ${person.username || ''}`.toLowerCase();
                                                    return hay.includes(query);
                                                });
                                                if (!people.length) {
                                                    return <Text style={styles.itemSub}>No people match.</Text>;
                                                }
                                                return people.map((person) => {
                                                    const keys = [person.user_id, person.username].map((v) => String(v || '').trim()).filter(Boolean);
                                                    const on = !intercomRestricted || keys.some((key) => intercomRecipientIds.some((id) => id.toLowerCase() === key.toLowerCase()));
                                                    return (
                                                        <TouchableOpacity
                                                            key={person.user_id || person.username || person.id}
                                                            style={styles.intercomRecipientRow}
                                                            onPress={() => toggleIntercomRecipient(person)}
                                                            disabled={!keys.length || intercomSaving}
                                                        >
                                                            <View style={{ flex: 1 }}>
                                                                <Text style={styles.itemName} numberOfLines={1}>{person.name || person.username || 'User'}</Text>
                                                                <Text style={styles.itemSub} numberOfLines={1}>{on ? 'Receives calls' : 'Does not receive calls'}</Text>
                                                            </View>
                                                            <View style={[styles.intercomToggle, on && styles.intercomToggleOn]}>
                                                                <View style={[styles.intercomToggleKnob, on && styles.intercomToggleKnobOn]} />
                                                            </View>
                                                        </TouchableOpacity>
                                                    );
                                                });
                                            })()}
                                        </ScrollView>
                                    </>
                                )}
                            </View>
                        </View>
                    </View>
                </>
                ) : null}
            </View>
            ) : null}

            {/* Data & System section is not used right now — re-enable by
                uncommenting this whole block.
            <View style={styles.section}>
                <Text style={styles.sectionHeader}>Data & System</Text>

                <TouchableOpacity style={styles.listItem} onPress={() => setPreferencedEntitiesModalVisible(true)}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Heart size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Preferenced Entities</Text>
                            <Text style={styles.itemSub}>Manage AI preferences inclusion</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/ai-preferences')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Sparkles size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>AI Learned Preferences</Text>
                            <Text style={styles.itemSub}>View smart automation patterns</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/analysis-monitor')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Play size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Run AI Analysis Now</Text>
                            <Text style={styles.itemSub}>Monitor learning process live</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>
                <View style={styles.listItem}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Brain size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>FaceID / Biometrics</Text>
                            <Text style={styles.itemSub}>Enable biometric login</Text>
                        </View>
                    </View>
                    <Switch
                        value={faceIdEnabled}
                        onValueChange={async (val) => {
                            setFaceIdEnabled(val);
                            await SecureStore.setItemAsync('face_id_enabled', val ? 'true' : 'false');
                            if (!val) {
                                await SecureStore.deleteItemAsync('saved_password');
                                await SecureStore.deleteItemAsync('saved_username');
                            } else {
                                Alert.alert(
                                    'Face ID enabled',
                                    'Log out and log in once with your password so Face ID can store your credentials. After that you can use Face ID on the login screen.',
                                );
                            }
                        }}
                        trackColor={{ false: '#767577', true: Colors.primary }}
                        thumbColor={faceIdEnabled ? '#fff' : '#f4f3f4'}
                    />
                </View>

                <TouchableOpacity style={styles.listItem} onPress={() => setPreferencesModalVisible(true)}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Brain size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>My Preferences</Text>
                            <Text style={styles.itemSub}>AI-powered room analysis</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>
                */}

            <View style={styles.section}>
                <Text style={styles.sectionHeader}>App Access</Text>

                {isHaOwner && (
                    <TouchableOpacity
                        style={styles.listItem}
                        onPress={() => router.push({
                            pathname: '/manage-users',
                            params: { userName: userName || storedUserName, adminUrl },
                        })}
                    >
                        <View style={styles.itemInfo}>
                            <View style={styles.iconContainer}>
                                <Users size={20} color={Colors.text} />
                            </View>
                            <View>
                                <Text style={styles.itemName}>Manage Users</Text>
                                <Text style={styles.itemSub}>Reset, create, or delete users (Owner)</Text>
                            </View>
                        </View>
                        <ChevronRight size={20} color={Colors.textDim} />
                    </TouchableOpacity>
                )}

                {isHaOwner && (
                    <TouchableOpacity
                        style={styles.listItem}
                        onPress={() => router.push({
                            pathname: '/app-roles',
                            params: { userName: userName || storedUserName, adminUrl },
                        })}
                    >
                        <View style={styles.itemInfo}>
                            <View style={styles.iconContainer}>
                                <ShieldCheck size={20} color={Colors.text} />
                            </View>
                            <View>
                                <Text style={styles.itemName}>App Roles & Access</Text>
                                <Text style={styles.itemSub}>Create roles and control screens, cameras & rooms (Owner)</Text>
                            </View>
                        </View>
                        <ChevronRight size={20} color={Colors.textDim} />
                    </TouchableOpacity>
                )}

                {isHaOwner && (
                    <TouchableOpacity style={styles.listItem} onPress={() => router.push('/active-users-history')}>
                        <View style={styles.itemInfo}>
                            <View style={styles.iconContainer}>
                                <Clock size={20} color={Colors.text} />
                            </View>
                            <View>
                                <Text style={styles.itemName}>Active Users History</Text>
                                <Text style={styles.itemSub}>Recent app sessions by user, device, and IP (Owner)</Text>
                            </View>
                        </View>
                        <ChevronRight size={20} color={Colors.textDim} />
                    </TouchableOpacity>
                )}

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/about')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <ScrollText size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>About</Text>
                            <Text style={styles.itemSub}>Version & Developer Info</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>
            </View>

            {/* Quick Actions section is not used right now — re-enable by
                uncommenting this whole block.
            <View style={styles.section}>
                <Text style={styles.sectionHeader}>Quick Actions</Text>

                <TouchableOpacity
                    style={styles.listItem}
                    onPress={() => {
                        if (onEditHome) onEditHome();
                        else router.push({ pathname: '/login', params: { mode: 'editHome' } });
                    }}
                >
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Home size={20} color={Colors.text} />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Home connection</Text>
                            <Text style={styles.itemSub}>Dashboard URL and local backup IP</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={onNetwork}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Wifi size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>Network</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/history')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Clock size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>History</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/my-statistics')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <BarChart2 size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>My Statistics</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/insights')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Activity size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>Insights</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/entity-history-picker')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <ScrollText size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>Entity History</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/dashboard-v3')}>
                    <View style={styles.itemInfo}>
                        <View style={[styles.iconContainer, { backgroundColor: 'rgba(137,71,202,0.2)' }]}>
                            <LayoutGrid size={20} color="#8947ca" />
                        </View>
                        <View>
                            <Text style={styles.itemName}>Go to V3</Text>
                            <Text style={styles.itemSub}>Tablet widget dashboard</Text>
                        </View>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>

                <TouchableOpacity style={styles.listItem} onPress={() => router.push('/tv-lab')}>
                    <View style={styles.itemInfo}>
                        <View style={styles.iconContainer}>
                            <Monitor size={20} color={Colors.text} />
                        </View>
                        <Text style={styles.itemName}>Test TV</Text>
                    </View>
                    <ChevronRight size={20} color={Colors.textDim} />
                </TouchableOpacity>
            </View>
            */}
        </ScrollView >
    );

    const saveNoticeDevice = async (entityId, patch) => {
        if (!adminUrl || !entityId) return;
        const previous = noticeDevices;
        setNoticeSaving(entityId);
        setNoticeDevices((prev) => prev.map((device) => (
            device.entity_id === entityId ? { ...device, ...patch } : device
        )));
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            const res = await authFetch(`${base}api/notifications/settings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ entity_id: entityId, ...patch }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) throw new Error(data.error || 'Could not save');
        } catch (e) {
            setNoticeDevices(previous);
            Alert.alert('Could not save', e?.message || 'Try again.');
        } finally {
            setNoticeSaving('');
        }
    };

    const saveNoticeRule = async (patch) => {
        if (!adminUrl) return;
        const previous = noticeRules;
        setNoticeSaving('rules');
        setNoticeRules((prev) => ({ ...prev, ...patch }));
        try {
            const base = adminUrl.endsWith('/') ? adminUrl : `${adminUrl}/`;
            const res = await authFetch(`${base}api/notifications/settings`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ rules: patch }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data.success === false) throw new Error(data.error || 'Could not save');
        } catch (e) {
            setNoticeRules(previous);
            Alert.alert('Could not save', e?.message || 'Try again.');
        } finally {
            setNoticeSaving('');
        }
    };

    const renderNotifications = () => {
        const groups = noticeTab === 'alerts' ? ALERT_GROUPS : NOTICE_GROUPS;
        const flag = noticeTab === 'alerts' ? 'alertArmed' : 'notify';
        const inTab = noticeDevices.filter((device) => groups.some((group) => group.id === device.group));
        const rooms = [...new Set(inTab.map((device) => String(device.area || '').trim()).filter(Boolean))]
            .sort((a, b) => a.localeCompare(b));
        const types = groups.filter((group) => inTab.some((device) => device.group === group.id));
        const q = noticeQuery.trim().toLowerCase();
        const filtered = inTab.filter((device) => {
            if (noticeRoom && String(device.area || '').trim() !== noticeRoom) return false;
            if (noticeType !== 'all' && device.group !== noticeType) return false;
            if (noticeStatus === 'on' && !device[flag]) return false;
            if (noticeStatus === 'off' && device[flag]) return false;
            if (q && !`${device.name} ${device.area} ${device.entity_id}`.toLowerCase().includes(q)) return false;
            return true;
        });
        const pageCount = Math.max(1, Math.ceil(filtered.length / NOTICE_PAGE));
        const safePage = Math.min(noticePage, pageCount - 1);
        const start = safePage * NOTICE_PAGE;
        const pageItems = filtered.slice(start, start + NOTICE_PAGE);
        const rangeLabel = filtered.length === 0
            ? '0'
            : `${start + 1}–${Math.min(start + NOTICE_PAGE, filtered.length)} of ${filtered.length}`;
        const showHouse = noticeTab === 'notifications'
            && !noticeRoom
            && (noticeStatus === 'all' || noticeRules.houseMode === (noticeStatus === 'on') || noticeRules.hubOffline === (noticeStatus === 'on'));
        const groupLabel = (id) => groups.find((group) => group.id === id)?.label || '';

        return (
            <ScrollView
                style={styles.noticeScreen}
                contentContainerStyle={styles.noticeScroll}
                showsVerticalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
            >
                <View style={styles.notifTabRow}>
                    <TouchableOpacity
                        style={[styles.notifTabBtn, noticeTab === 'alerts' && styles.notifTabBtnActive]}
                        onPress={() => { setNoticeTab('alerts'); setNoticeType('all'); setNoticePage(0); }}
                    >
                        <View style={styles.noticeAlertDot} />
                        <Text style={[styles.notifTabText, noticeTab === 'alerts' && styles.notifTabTextActive]}>Alerts</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                        style={[styles.notifTabBtn, noticeTab === 'notifications' && styles.notifTabBtnActive]}
                        onPress={() => { setNoticeTab('notifications'); setNoticeType('all'); setNoticePage(0); }}
                    >
                        <Text style={[styles.notifTabText, noticeTab === 'notifications' && styles.notifTabTextActive]}>Notifications</Text>
                    </TouchableOpacity>
                </View>

                <View style={styles.noticeSearchWrap}>
                    <Search size={16} color="rgba(237,237,245,0.35)" />
                    <TextInput
                        value={noticeQuery}
                        onChangeText={(value) => { setNoticeQuery(value); setNoticePage(0); }}
                        placeholder="Search by name"
                        placeholderTextColor="rgba(237,237,245,0.35)"
                        style={styles.noticeSearch}
                        autoCorrect={false}
                        autoCapitalize="none"
                    />
                </View>

                <View style={styles.noticeChipClip}>
                <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={styles.noticeChipRow} contentContainerStyle={styles.noticeChips}>
                    <NoticeChip label="All rooms" on={!noticeRoom} onPress={() => { setNoticeRoom(''); setNoticePage(0); }} />
                    {rooms.map((name) => (
                        <NoticeChip key={name} label={name} on={noticeRoom === name} onPress={() => { setNoticeRoom(name); setNoticePage(0); }} />
                    ))}
                </ScrollView>
                </View>

                <View style={styles.noticeChipClip}>
                <ScrollView horizontal nestedScrollEnabled showsHorizontalScrollIndicator={false} style={styles.noticeChipRow} contentContainerStyle={styles.noticeChips}>
                    {[
                        { id: 'all', label: 'All' },
                        { id: 'on', label: 'On' },
                        { id: 'off', label: 'Off' },
                    ].map((item) => (
                        <NoticeChip
                            key={item.id}
                            label={item.label}
                            on={noticeStatus === item.id}
                            onPress={() => { setNoticeStatus(item.id); setNoticePage(0); }}
                        />
                    ))}
                    <NoticeChip label="All types" on={noticeType === 'all'} onPress={() => { setNoticeType('all'); setNoticePage(0); }} />
                    {types.map((group) => (
                        <NoticeChip
                            key={group.id}
                            label={group.label}
                            on={noticeType === group.id}
                            onPress={() => { setNoticeType(group.id); setNoticePage(0); }}
                        />
                    ))}
                </ScrollView>
                </View>

                {entitiesLoading ? (
                    <ActivityIndicator color={Colors.primary} style={{ marginVertical: 24 }} />
                ) : (
                    <View>
                        {showHouse && (
                            <View style={styles.noticeHouse}>
                                {(noticeStatus === 'all' || noticeRules.houseMode === (noticeStatus === 'on')) && (
                                    <NoticeRow
                                        name="House armed or disarmed"
                                        detail="One notification when the house changes."
                                        on={!!noticeRules.houseMode}
                                        disabled={noticeSaving === 'rules'}
                                        onChange={(value) => saveNoticeRule({ houseMode: value })}
                                    />
                                )}
                                {(noticeStatus === 'all' || noticeRules.hubOffline === (noticeStatus === 'on')) && (
                                    <NoticeRow
                                        name="Hub lost connection"
                                        detail="One notification when the hub is offline."
                                        on={!!noticeRules.hubOffline}
                                        disabled={noticeSaving === 'rules'}
                                        onChange={(value) => saveNoticeRule({ hubOffline: value })}
                                    />
                                )}
                            </View>
                        )}
                        {pageItems.length === 0 ? (
                            <Text style={styles.itemSub}>Nothing matches.</Text>
                        ) : pageItems.map((device) => (
                            <NoticeRow
                                key={device.entity_id}
                                name={device.name}
                                detail={[groupLabel(device.group), device.area].filter(Boolean).join(' · ')}
                                on={!!device[flag]}
                                disabled={noticeSaving === device.entity_id}
                                onChange={(value) => saveNoticeDevice(device.entity_id, { [flag]: value })}
                            />
                        ))}
                    </View>
                )}

                <View style={styles.noticePager}>
                    <TouchableOpacity
                        style={styles.noticePageBtn}
                        disabled={safePage === 0}
                        onPress={() => setNoticePage((current) => Math.max(0, current - 1))}
                    >
                        <ChevronLeft size={16} color={safePage === 0 ? 'rgba(237,237,245,0.25)' : Colors.text} />
                        <Text style={[styles.noticePageText, safePage === 0 && styles.noticePageTextOff]}>Previous</Text>
                    </TouchableOpacity>
                    <Text style={styles.noticePageCount}>{rangeLabel}</Text>
                    <TouchableOpacity
                        style={styles.noticePageBtn}
                        disabled={safePage >= pageCount - 1}
                        onPress={() => setNoticePage((current) => Math.min(pageCount - 1, current + 1))}
                    >
                        <Text style={[styles.noticePageText, safePage >= pageCount - 1 && styles.noticePageTextOff]}>Next</Text>
                        <ChevronRight size={16} color={safePage >= pageCount - 1 ? 'rgba(237,237,245,0.25)' : Colors.text} />
                    </TouchableOpacity>
                </View>

                {noticeTab === 'alerts' && (
                    <View style={styles.noticeRemind}>
                        <Text style={styles.itemSub}>Remind again while armed</Text>
                        {renderDelay('alert_armed_reminder_ms', armedReminderMin, setArmedReminderMin)}
                    </View>
                )}
            </ScrollView>
        );
    };

    const renderAccount = () => {
        const activeAccount = savedAccounts.find((a) => a.id === activeAccountId);
        return (
        <ScrollView contentContainerStyle={styles.listContent}>
            <View style={styles.section}>
                <Text style={styles.sectionHeader}>Signed in as</Text>
                <View style={styles.profileBlock}>
                    <Text style={styles.profileName} disableTranslation>{displayName}</Text>
                    <Text style={styles.profileRole}>{activeAccount?.profileName || roleName || 'User'}</Text>
                </View>
            </View>

            <View style={styles.section}>
                <View style={styles.accountSectionHeaderRow}>
                    <Text style={styles.accountSectionTitle}>Signed-In Accounts</Text>
                    {savedAccounts.length > 0 && (
                        <View style={styles.accountCountBadge}>
                            <Text style={styles.accountCountText}>{savedAccounts.length}</Text>
                        </View>
                    )}
                </View>
                <Text style={styles.accountSectionHint}>
                    Accounts saved on this device. Remove any you no longer need.
                </Text>

                {loadingAccounts ? (
                    <ActivityIndicator color={Colors.primary} style={{ marginVertical: 20 }} />
                ) : savedAccounts.length === 0 ? (
                    <Text style={styles.itemSub}>No saved accounts found.</Text>
                ) : (
                    <View style={styles.accountList}>
                        {savedAccounts.map((account) => {
                            const isActive = account.id === activeAccountId;
                            const busy = removingAccountId === account.id;
                            const displayLabel = capitalizeWords(account.name || account.username) || 'User';
                            const initial = displayLabel.trim().charAt(0).toUpperCase() || '?';
                            return (
                                <View
                                    key={account.id}
                                    style={[styles.accountCard, isActive && styles.accountCardActive]}
                                >
                                    <View style={[styles.accountAvatar, isActive && styles.accountAvatarActive]}>
                                        <Text style={styles.accountAvatarText}>{initial}</Text>
                                    </View>

                                    <View style={styles.accountMeta}>
                                        <View style={styles.accountNameRow}>
                                            <Text style={styles.accountName} numberOfLines={1} disableTranslation>
                                                {displayLabel}
                                            </Text>
                                            {isActive && (
                                                <View style={styles.activeBadge}>
                                                    <Text style={styles.activeBadgeText}>ACTIVE</Text>
                                                </View>
                                            )}
                                        </View>
                                        <Text style={styles.accountSub} numberOfLines={1} disableTranslation>
                                            {account.username}
                                            {account.profileName ? `  ·  ${account.profileName}` : ''}
                                        </Text>
                                    </View>

                                    <TouchableOpacity
                                        style={[styles.accountRemoveBtn, busy && { opacity: 0.6 }]}
                                        onPress={() => handleRemoveAccount(account)}
                                        disabled={!!removingAccountId}
                                        hitSlop={6}
                                        activeOpacity={0.75}
                                    >
                                        {busy ? (
                                            <ActivityIndicator size="small" color={Colors.error} />
                                        ) : (
                                            <Text style={styles.accountRemoveText}>Remove</Text>
                                        )}
                                    </TouchableOpacity>
                                </View>
                            );
                        })}
                    </View>
                )}
            </View>

            <View style={styles.section}>
                {logoutButton}
            </View>
        </ScrollView>
        );
    };




    return (
        <View style={styles.container}>
            <View style={styles.header}>
                <Text style={styles.title}>{settingsAllowed ? 'Settings' : 'Account'}</Text>
            </View>

            {!settingsReady ? (
                <View style={styles.loadingScreen}>
                    <ActivityIndicator size="large" color={Colors.primary} />
                    <Text style={styles.loadingText}>Loading settings…</Text>
                </View>
            ) : !settingsAllowed ? (
                <ScrollView contentContainerStyle={styles.listContent}>
                    <View style={styles.section}>
                        <Text style={styles.sectionHeader}>Signed in as</Text>
                        <View style={styles.profileBlock}>
                            <Text style={styles.profileName} disableTranslation>{displayName}</Text>
                            <Text style={styles.profileRole}>{roleName || 'User'}</Text>
                            <Text style={styles.restrictedHint}>Settings are restricted for this role.</Text>
                        </View>
                    </View>
                    <View style={styles.section}>
                        <LanguageSetting />
                    </View>
                    <View style={styles.section}>
                        {logoutButton}
                    </View>
                </ScrollView>
            ) : (
                <>
            <View style={styles.tabs} collapsable={false}>
                {[
                    { id: 'general', label: 'General' },
                    { id: 'notifications', label: 'Notifications' },
                    /* Not used right now — re-enable by uncommenting these tabs.
                    { id: 'areas', label: 'Areas' },
                    { id: 'entities', label: 'Entities' },
                    { id: 'ai', label: 'A.I.' },
                    */
                    { id: 'account', label: 'Account' },
                ].map((tab) => {
                    const selected = activeTab === tab.id;
                    return (
                        <Pressable
                            key={tab.id}
                            style={({ pressed }) => [
                                styles.tab,
                                selected && styles.activeTab,
                                pressed && styles.tabPressed,
                            ]}
                            onPress={() => {
                                setActiveTab(tab.id);
                                setSelectedArea(null);
                            }}
                            hitSlop={6}
                            accessibilityRole="tab"
                            accessibilityState={{ selected }}
                            accessibilityLabel={tab.label}
                        >
                            <Text
                                style={[styles.tabText, selected && styles.activeTabText]}
                                numberOfLines={1}
                                adjustsFontSizeToFit
                                minimumFontScale={0.85}
                            >
                                {tab.label}
                            </Text>
                        </Pressable>
                    );
                })}
            </View>

            <View style={styles.content} collapsable={false}>
                {activeTab === 'general' && renderGeneralSettings()}
                {activeTab === 'notifications' && renderNotifications()}
                {/* Not used right now — re-enable by uncommenting these along with their tabs above.
                {activeTab === 'areas' && (selectedArea ? renderAreaDetails() : renderAreaList())}
                {activeTab === 'entities' && renderEntitiesList()}
                {activeTab === 'ai' && renderAIConfig()}
                */}
                {activeTab === 'account' && renderAccount()}
            </View>
                </>
            )}

            <MonitoredEntitiesModal
                visible={monitoredModalVisible}
                onClose={() => setMonitoredModalVisible(false)}
                adminUrl={adminUrl}
                onApplied={onEntitiesChanged}
            />
            <AlertEntitiesModal
                visible={alertModalVisible}
                onClose={() => setAlertModalVisible(false)}
                adminUrl={adminUrl}
            />
            <MyPreferencesModal
                visible={preferencesModalVisible}
                onClose={() => setPreferencesModalVisible(false)}
                adminUrl={adminUrl}
            />
            <PreferencedEntitiesModal
                visible={preferencedEntitiesModalVisible}
                onClose={() => setPreferencedEntitiesModalVisible(false)}
                adminUrl={adminUrl}
            />
        </View >
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        paddingTop: 60,
        paddingHorizontal: 20,
    },
    header: {
        marginBottom: 20,
    },
    title: {
        ...Heading.xl,
        color: '#fff',
    },
    loadingScreen: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingBottom: 80,
        gap: 14,
    },
    loadingText: {
        color: 'rgba(237,237,245,0.5)',
        fontSize: 14,
        fontFamily: CF.medium,
    },
    tabsScroll: {
        flexGrow: 0,
        marginBottom: 16,
        maxHeight: 48,
        zIndex: 2,
        elevation: 2,
    },
    tabs: {
        flexDirection: 'row',
        alignItems: 'center',
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderRadius: 999,
        padding: 4,
        marginBottom: 16,
        // Keep above settings content, but below the app footer (TabBar ~10000)
        zIndex: 2,
        elevation: 2,
    },
    entitySwitchRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginBottom: 4,
    },
    entitySearch: {
        marginTop: 8,
        marginBottom: 8,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.1)',
        backgroundColor: 'rgba(255,255,255,0.05)',
        color: Colors.text,
        paddingHorizontal: 14,
        paddingVertical: 10,
        fontSize: 14,
    },
    alertGroupLabel: {
        color: Colors.textDim,
        fontSize: 11,
        fontFamily: CF.semibold,
        letterSpacing: 0.6,
        textTransform: 'uppercase',
        marginTop: 10,
        marginBottom: 4,
    },
    entityIntro: {
        color: Colors.textDim,
        fontSize: 13,
        lineHeight: 18,
        marginTop: 4,
    },
    entityFilters: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 12,
    },
    entityFilter: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    entityFilterOn: {
        backgroundColor: 'rgba(3,169,244,0.18)',
        borderColor: Colors.primary,
    },
    entityFilterText: {
        color: Colors.textDim,
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    entityFilterTextOn: {
        color: '#fff',
    },
    entityCard: {
        backgroundColor: 'rgba(255,255,255,0.04)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        borderRadius: 16,
        padding: 12,
        marginBottom: 10,
    },
    entityCardMuted: {
        opacity: 0.72,
    },
    entityCardTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
    },
    entityIcon: {
        width: 36,
        height: 36,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
    },
    entityCardText: {
        flex: 1,
        minWidth: 0,
    },
    entityCardName: {
        color: Colors.text,
        fontSize: 15,
        fontFamily: CF.semibold,
    },
    entityCardMeta: {
        color: Colors.textDim,
        fontSize: 12,
        marginTop: 2,
    },
    entityCardActions: {
        flexDirection: 'row',
        gap: 8,
        marginTop: 12,
    },
    entityPill: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        minHeight: 36,
        borderRadius: 10,
        backgroundColor: 'rgba(255,255,255,0.04)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    entityPillOn: {
        backgroundColor: 'rgba(3,169,244,0.16)',
        borderColor: 'rgba(3,169,244,0.55)',
    },
    entityPillDanger: {
        backgroundColor: 'rgba(239,83,80,0.16)',
        borderColor: 'rgba(239,83,80,0.55)',
    },
    entityPillDisabled: {
        opacity: 0.45,
    },
    entityPillText: {
        color: Colors.textDim,
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    entityPillTextOn: {
        color: '#fff',
    },
    tab: {
        flex: 1,
        minHeight: 40,
        paddingHorizontal: 8,
        paddingVertical: 10,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 999,
    },
    tabPressed: {
        opacity: 0.7,
    },
    activeTab: {
        backgroundColor: 'rgba(255,255,255,0.12)',
    },
    tabText: {
        color: 'rgba(237,237,245,0.45)',
        fontFamily: CF.semibold,
        fontSize: 14,
        textAlign: 'center',
    },
    activeTabText: {
        color: '#fff',
        fontFamily: CF.semibold,
        fontSize: 14,
    },
    content: {
        flex: 1,
        zIndex: 1,
    },
    listContent: {
        paddingBottom: 120, // Increased to avoid TabBar overlap
    },
    listItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 16,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.05)',
    },
    widgetHint: {
        color: Colors.textDim,
        fontSize: 13,
        lineHeight: 18,
        marginBottom: 8,
    },
    widgetCount: {
        color: Colors.textDim,
        fontSize: 12,
        fontFamily: CF.semibold,
        marginBottom: 8,
    },
    widgetSelected: {
        borderRadius: 12,
        backgroundColor: 'rgba(255,255,255,0.03)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
        paddingHorizontal: 12,
        marginBottom: 4,
    },
    widgetRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 14,
        gap: 10,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.06)',
    },
    widgetRowLast: {
        borderBottomWidth: 0,
    },
    widgetName: {
        color: Colors.text,
        fontSize: 16,
        fontFamily: CF.semibold,
    },
    widgetActions: {
        flexDirection: 'row',
        alignItems: 'center',
        flexShrink: 0,
        gap: 14,
    },
    widgetEntity: {
        color: Colors.textDim,
        fontSize: 11,
        marginTop: 2,
    },
    widgetRowText: {
        flex: 1,
        minWidth: 0,
    },
    widgetOrder: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
    },
    widgetIconGrid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        paddingBottom: 12,
    },
    widgetFilters: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginBottom: 8,
    },
    widgetFilter: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    widgetFilterOn: {
        backgroundColor: 'rgba(3,169,244,0.18)',
        borderColor: Colors.primary,
    },
    widgetFilterText: {
        color: Colors.textDim,
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    widgetFilterTextOn: {
        color: '#fff',
    },
    widgetResultList: {
        maxHeight: 280,
        borderRadius: 12,
        backgroundColor: 'rgba(255,255,255,0.03)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.06)',
    },
    widgetResultContent: {
        paddingHorizontal: 12,
    },
    widgetAdd: {
        color: Colors.primary,
        fontSize: 14,
        fontFamily: CF.semibold,
    },
    widgetRemove: {
        color: '#f59e0b',
        fontSize: 14,
        fontFamily: CF.semibold,
    },
    itemInfo: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        flex: 1,
    },
    iconContainer: {
        width: 40,
        height: 40,
        borderRadius: 20,
        backgroundColor: 'rgba(255,255,255,0.05)',
        justifyContent: 'center',
        alignItems: 'center',
    },
    itemName: {
        color: Colors.text,
        fontSize: 16,
        fontFamily: CF.medium,
        flex: 1, // Added flex to handle long texts
    },
    itemSub: {
        color: Colors.textDim,
        fontSize: 12,
    },
    reminderChips: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 8,
        marginTop: 10,
    },
    reminderChip: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    reminderChipActive: {
        backgroundColor: 'rgba(137,71,202,0.25)',
        borderColor: Colors.primary,
    },
    reminderChipText: {
        color: Colors.textDim,
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    reminderChipTextActive: {
        color: '#fff',
    },
    alertLevelRow: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
        paddingVertical: 10,
        paddingHorizontal: 4,
    },
    levelDot: {
        width: 14,
        height: 14,
        borderRadius: 7,
        marginTop: 4,
    },
    notifTabRow: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 12,
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 14,
        padding: 4,
    },
    notifTabBtn: {
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 6,
        minHeight: 40,
        borderRadius: 11,
    },
    notifTabBtnActive: {
        backgroundColor: Colors.primary,
    },
    notifTabText: {
        color: 'rgba(237,237,245,0.55)',
        fontSize: 15,
        fontFamily: CF.semibold,
    },
    notifTabTextActive: {
        color: '#fff',
    },
    noticeScreen: {
        flex: 1,
    },
    noticeScroll: {
        paddingBottom: 140,
    },
    noticeAlertDot: {
        width: 8,
        height: 8,
        borderRadius: 4,
        backgroundColor: '#ff3b30',
    },
    noticeSearchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        height: 44,
        marginBottom: 12,
        borderRadius: 22,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        backgroundColor: 'rgba(255,255,255,0.05)',
        paddingHorizontal: 14,
        gap: 8,
    },
    noticeSearch: {
        flex: 1,
        height: 44,
        color: Colors.text,
        paddingVertical: 0,
        fontSize: 15,
    },
    noticeChipClip: {
        width: '100%',
        marginBottom: 8,
    },
    noticeChipRow: {
        flexGrow: 0,
    },
    noticeChips: {
        alignItems: 'center',
        gap: 8,
        paddingRight: 8,
    },
    noticeChip: {
        height: 34,
        justifyContent: 'center',
        borderRadius: 999,
        paddingHorizontal: 14,
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    noticeChipOn: {
        backgroundColor: '#ededf5',
    },
    noticeChipText: {
        fontSize: 12,
        fontFamily: CF.semibold,
        color: 'rgba(237,237,245,0.7)',
    },
    noticeChipTextOn: {
        color: '#12121e',
    },
    noticeList: {
        flex: 1,
    },
    noticeListContent: {
        paddingBottom: 8,
    },
    noticeHouse: {
        marginBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.06)',
    },
    noticeRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 14,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.06)',
    },
    noticeCopy: {
        flex: 1,
        minWidth: 0,
        paddingRight: 12,
    },
    noticeName: {
        color: Colors.text,
        fontSize: 16,
        fontFamily: CF.semibold,
    },
    noticePager: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingTop: 8,
        paddingBottom: 4,
    },
    noticePageBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingVertical: 6,
    },
    noticePageText: {
        fontSize: 13,
        fontFamily: CF.semibold,
        color: Colors.text,
    },
    noticePageTextOff: {
        color: 'rgba(237,237,245,0.25)',
    },
    noticePageCount: {
        fontSize: 12,
        color: 'rgba(237,237,245,0.45)',
        fontFamily: CF.medium,
    },
    noticeRemind: {
        paddingTop: 4,
        paddingBottom: 8,
    },
    intercomPeopleList: {
        maxHeight: 280,
        marginTop: 4,
    },
    intercomRecipientRow: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingVertical: 8,
        paddingHorizontal: 10,
        borderRadius: 10,
        backgroundColor: 'rgba(255,255,255,0.03)',
    },
    intercomToggle: {
        width: 42,
        height: 24,
        borderRadius: 12,
        backgroundColor: 'rgba(255,255,255,0.12)',
        padding: 2,
        justifyContent: 'center',
    },
    intercomToggleOn: {
        backgroundColor: Colors.primary,
    },
    intercomToggleKnob: {
        width: 20,
        height: 20,
        borderRadius: 10,
        backgroundColor: '#fff',
    },
    intercomToggleKnobOn: {
        transform: [{ translateX: 18 }],
    },
    stateText: {
        color: Colors.textDim,
        fontSize: 14,
    },
    backBtn: {
        marginBottom: 16,
    },
    backText: {
        color: Colors.primary,
        fontSize: 16,
        fontFamily: CF.semibold,
    },
    detailTitle: {
        ...Heading.md,
        color: Colors.text,
        marginBottom: 16,
    },
    deviceItem: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        paddingVertical: 12,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.05)',
    },
    deviceInfo: {
        flex: 1,
    },
    deviceName: {
        color: Colors.text,
        fontSize: 16,
    },
    deviceEntity: {
        color: Colors.textDim,
        fontSize: 12,
    },
    deviceState: {
        color: Colors.text,
        fontWeight: '600',
    },
    emptyText: {
        color: Colors.textDim,
        textAlign: 'center',
        marginTop: 40,
        fontStyle: 'italic',
    },
    // AI Config Styles
    centered: {
        flex: 1,
        justifyContent: 'center',
        alignItems: 'center',
    },
    section: {
        marginBottom: 24,
    },
    sectionHeader: {
        color: Colors.text,
        fontSize: 18,
        fontWeight: 'bold',
        marginBottom: 12,
    },
    collapseHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 12,
    },
    collapseTitle: {
        marginBottom: 0,
        flex: 1,
    },
    modelSelector: {
        flexDirection: 'row',
        gap: 10,
    },
    modelOption: {
        flex: 1,
        paddingVertical: 12,
        paddingHorizontal: 8,
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderColor: 'transparent',
        flexDirection: 'row',
        gap: 6
    },
    activeModelOption: {
        backgroundColor: Colors.primary + '20', // 20% opacity
        borderColor: Colors.primary,
    },
    modelText: {
        color: Colors.textDim,
        fontWeight: '600',
    },
    activeModelText: {
        color: Colors.primary,
    },
    inputContainer: {
        marginBottom: 16,
    },
    inputLabel: {
        color: Colors.textDim,
        marginBottom: 8,
        fontSize: 14,
    },
    input: {
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderRadius: 12,
        padding: 16,
        color: '#fff',
        fontSize: 16,
    },
    inputRow: {
        flexDirection: 'row',
        gap: 10,
        alignItems: 'center'
    },
    testBtn: {
        backgroundColor: 'rgba(255,255,255,0.1)',
        paddingVertical: 16,
        paddingHorizontal: 20,
        borderRadius: 12,
        justifyContent: 'center',
        alignItems: 'center',
    },
    testBtnText: {
        color: Colors.primary,
        fontWeight: 'bold',
        fontSize: 14
    },
    saveBtn: {
        backgroundColor: Colors.primary,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 16,
        borderRadius: 16,
        gap: 10,
        marginTop: 10
    },
    saveBtnText: {
        color: '#fff',
        fontWeight: 'bold',
        fontSize: 16,
    },
    // Account Styles
    profileBlock: {
        paddingBottom: 4,
    },
    profileName: {
        fontSize: 22,
        fontFamily: CF.semibold,
        color: Colors.text,
        marginBottom: 4,
    },
    profileRole: {
        fontSize: 14,
        fontFamily: CF.regular,
        color: Colors.textDim,
    },
    restrictedHint: {
        marginTop: 10,
        fontSize: 13,
        fontFamily: CF.medium,
        color: 'rgba(255,255,255,0.45)',
    },
    logoutIconWrap: {
        backgroundColor: 'rgba(239,68,68,0.12)',
    },
    logoutItemName: {
        color: Colors.error,
        fontSize: 16,
        fontFamily: CF.medium,
    },
    accountSectionHeaderRow: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        marginBottom: 4,
    },
    accountSectionTitle: {
        flex: 1,
        color: Colors.text,
        fontSize: 18,
        fontWeight: 'bold',
        marginRight: 12,
    },
    accountCountBadge: {
        width: 28,
        height: 28,
        borderRadius: 14,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    accountCountText: {
        color: 'rgba(237,237,245,0.7)',
        fontSize: 13,
        fontFamily: CF.semibold,
    },
    accountSectionHint: {
        color: 'rgba(237,237,245,0.4)',
        fontSize: 12,
        fontFamily: CF.regular,
        marginTop: 4,
        marginBottom: 14,
        lineHeight: 17,
    },
    accountList: {
        gap: 10,
    },
    accountCard: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 12,
        borderRadius: 16,
        backgroundColor: 'rgba(255,255,255,0.035)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    accountCardActive: {
        backgroundColor: 'rgba(137, 71, 202, 0.12)',
        borderColor: 'rgba(137, 71, 202, 0.4)',
    },
    accountAvatar: {
        width: 44,
        height: 44,
        borderRadius: 22,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    accountAvatarActive: {
        backgroundColor: Colors.primary,
    },
    accountAvatarText: {
        color: '#fff',
        fontSize: 17,
        fontFamily: CF.semibold,
    },
    accountMeta: {
        flex: 1,
        minWidth: 0,
        gap: 3,
    },
    accountNameRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    accountName: {
        color: '#fff',
        fontSize: 15,
        fontFamily: CF.semibold,
        flexShrink: 1,
    },
    activeBadge: {
        backgroundColor: 'rgba(137, 71, 202, 0.25)',
        borderWidth: 1,
        borderColor: 'rgba(137, 71, 202, 0.5)',
        borderRadius: 8,
        paddingHorizontal: 6,
        paddingVertical: 2,
    },
    activeBadgeText: {
        color: Colors.primary,
        fontSize: 9.5,
        fontFamily: CF.semibold,
        letterSpacing: 0.4,
    },
    accountSub: {
        color: 'rgba(237,237,245,0.45)',
        fontSize: 12,
        fontFamily: CF.regular,
    },
    accountRemoveBtn: {
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 8,
        backgroundColor: 'rgba(239,68,68,0.1)',
    },
    accountRemoveText: {
        color: Colors.error,
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    langChoices: {
        flexDirection: 'row',
        gap: 8,
        marginStart: 52,
        marginTop: 12,
    },
    langChoice: {
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 999,
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        backgroundColor: 'rgba(255,255,255,0.05)',
    },
    langChoiceOn: {
        backgroundColor: 'rgba(137,71,202,0.25)',
        borderColor: Colors.primary,
    },
    langChoiceText: {
        color: Colors.textDim,
        fontSize: 14,
        fontFamily: CF.semibold,
    },
    langChoiceTextOn: {
        color: '#fff',
    },
});

export default memo(SettingsView);
