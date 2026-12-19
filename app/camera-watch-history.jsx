import { useCallback, useEffect, useMemo, useState } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, FlatList, ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { LinearGradient } from 'expo-linear-gradient';
import { StatusBar } from 'expo-status-bar';
import { ChevronLeft, History } from 'lucide-react-native';
import { getAdminUrl } from '../utils/storage';
import { fetchCameraWatchHistory } from '../services/cameraWatch';
import { formatCameraName } from '../utils/formatDisplayName';
import { CF } from '../utils/typography';

const RANGES = [
    { id: 'today', label: 'Today', days: 2 },
    { id: '7', label: '7 days', days: 7 },
    { id: '30', label: '30 days', days: 30 },
    { id: '90', label: '3 months', days: 90 },
];

const AD_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function formatWatched(ms) {
    const total = Math.max(0, Math.round((Number(ms) || 0) / 1000));
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor((total % 3600) / 60);
    const seconds = total % 60;
    if (hours) return minutes ? `${hours}h ${minutes}m` : `${hours}h`;
    if (minutes) return `${minutes}m`;
    return `${seconds}s`;
}

function formatWhen(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    const month = AD_MONTHS[date.getMonth()];
    const day = date.getDate();
    const year = date.getFullYear();
    let hours = date.getHours();
    const minutes = String(date.getMinutes()).padStart(2, '0');
    const suffix = hours >= 12 ? 'PM' : 'AM';
    hours = hours % 12 || 12;
    return `${month} ${day}, ${year}, ${hours}:${minutes} ${suffix}`;
}

function sameCamera(rowCamera, selected) {
    const left = String(rowCamera || '').replace(/^camera\./, '').trim().toLowerCase();
    const right = String(selected || '').replace(/^camera\./, '').trim().toLowerCase();
    return !!left && left === right;
}

export default function CameraWatchHistoryPage() {
    const router = useRouter();
    const insets = useSafeAreaInsets();
    const params = useLocalSearchParams();
    const lockedCamera = String(params.camera || '').trim();
    const [rows, setRows] = useState([]);
    const [loading, setLoading] = useState(true);
    const [refreshing, setRefreshing] = useState(false);
    const [rangeId, setRangeId] = useState('7');
    const [cameraFilter, setCameraFilter] = useState('all');
    const [personFilter, setPersonFilter] = useState('all');

    const load = useCallback(async (pull) => {
        if (pull) setRefreshing(true);
        else setLoading(true);
        try {
            const adminUrl = await getAdminUrl();
            const range = RANGES.find((item) => item.id === rangeId) || RANGES[1];
            const history = await fetchCameraWatchHistory(
                adminUrl,
                lockedCamera ? { name: lockedCamera } : null,
                { days: range.days, limit: 500 },
            );
            setRows(Array.isArray(history) ? history : []);
        } catch {
            setRows([]);
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [lockedCamera, rangeId]);

    useEffect(() => {
        load(false);
    }, [load]);

    const cameras = useMemo(() => {
        const names = [];
        rows.forEach((row) => {
            const name = String(row.camera || '').trim();
            if (name && !names.some((item) => sameCamera(item, name))) names.push(name);
        });
        return names.sort((a, b) => formatCameraName(a).localeCompare(formatCameraName(b)));
    }, [rows]);

    const people = useMemo(() => {
        const names = [];
        rows.forEach((row) => {
            const name = String(row.userName || '').trim() || 'Someone';
            if (!names.some((item) => item.toLowerCase() === name.toLowerCase())) names.push(name);
        });
        return names.sort((a, b) => a.localeCompare(b));
    }, [rows]);

    const visible = useMemo(() => {
        const startOfToday = new Date();
        startOfToday.setHours(0, 0, 0, 0);
        return rows.filter((row) => {
            if (lockedCamera && !sameCamera(row.camera, lockedCamera)) return false;
            if (!lockedCamera && cameraFilter !== 'all' && !sameCamera(row.camera, cameraFilter)) return false;
            const person = String(row.userName || '').trim() || 'Someone';
            if (personFilter !== 'all' && person.toLowerCase() !== personFilter.toLowerCase()) return false;
            if (rangeId === 'today') {
                const started = new Date(row.startedAt);
                if (Number.isNaN(started.getTime()) || started < startOfToday) return false;
            }
            return true;
        });
    }, [rows, lockedCamera, cameraFilter, personFilter, rangeId]);

    const title = lockedCamera
        ? (formatCameraName(lockedCamera) || lockedCamera)
        : 'Camera history';

    return (
        <View style={styles.container}>
            <Stack.Screen options={{ headerShown: false }} />
            <LinearGradient colors={['#12122A', '#09091A', '#09091A']} style={StyleSheet.absoluteFill} />
            <StatusBar style="light" />
            <View style={{ flex: 1, paddingTop: insets.top, paddingBottom: insets.bottom }}>
                <View style={styles.header}>
                    <TouchableOpacity onPress={() => router.back()} style={styles.backBtn} activeOpacity={0.75}>
                        <ChevronLeft size={22} color="#fff" />
                    </TouchableOpacity>
                    <View style={styles.headerText}>
                        <View style={styles.titleRow}>
                            <History size={16} color="#8947ca" />
                            <Text style={styles.title}>{title}</Text>
                        </View>
                        <Text style={styles.subtitle}>
                            {lockedCamera ? 'Who watched this camera' : 'Who watched any camera on this home'}
                        </Text>
                    </View>
                </View>

                <View style={styles.filters}>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                        {RANGES.map((range) => {
                            const on = rangeId === range.id;
                            return (
                                <TouchableOpacity
                                    key={range.id}
                                    style={[styles.chip, on && styles.chipOn]}
                                    onPress={() => setRangeId(range.id)}
                                >
                                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{range.label}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </ScrollView>
                    {!lockedCamera && cameras.length > 1 ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                            <FilterChip label="All cameras" on={cameraFilter === 'all'} onPress={() => setCameraFilter('all')} />
                            {cameras.map((name) => (
                                <FilterChip
                                    key={name}
                                    label={formatCameraName(name) || name}
                                    on={cameraFilter !== 'all' && sameCamera(name, cameraFilter)}
                                    onPress={() => setCameraFilter(name)}
                                />
                            ))}
                        </ScrollView>
                    ) : null}
                    {people.length > 1 ? (
                        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                            <FilterChip label="Everyone" on={personFilter === 'all'} onPress={() => setPersonFilter('all')} />
                            {people.map((name) => (
                                <FilterChip
                                    key={name}
                                    label={name}
                                    keepEnglish
                                    on={personFilter.toLowerCase() === name.toLowerCase()}
                                    onPress={() => setPersonFilter(name)}
                                />
                            ))}
                        </ScrollView>
                    ) : null}
                </View>

                {loading ? (
                    <ActivityIndicator color="#fff" style={{ marginTop: 32 }} />
                ) : (
                    <FlatList
                        data={visible}
                        keyExtractor={(item) => String(item.id)}
                        contentContainerStyle={visible.length ? styles.list : styles.emptyWrap}
                        refreshControl={(
                            <RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor="#fff" />
                        )}
                        ListEmptyComponent={<Text style={styles.empty}>No watching history for this filter.</Text>}
                        renderItem={({ item }) => {
                            const live = !!item.live;
                            const person = item.userName || 'Someone';
                            const device = item.deviceName || item.platform || 'iPhone';
                            return (
                                <View style={styles.card}>
                                    <View style={styles.cardTop}>
                                        <View style={styles.cardIdentity}>
                                            {!lockedCamera ? (
                                                <Text style={styles.camera}>
                                                    {formatCameraName(item.camera) || item.camera || 'Camera'}
                                                </Text>
                                            ) : null}
                                            <Text style={styles.name} disableTranslation>{person}</Text>
                                            <Text style={styles.device} disableTranslation>{device}</Text>
                                        </View>
                                        <View style={[styles.pill, live && styles.pillLive]}>
                                            <Text style={[styles.pillText, live && styles.pillTextLive]}>
                                                {live ? 'Live' : formatWatched(item.durationMs)}
                                            </Text>
                                        </View>
                                    </View>
                                    <View style={styles.timeLine}>
                                        <View style={styles.timeCol}>
                                            <Text style={styles.timeLabel}>Started</Text>
                                            <Text style={styles.timeValue} disableTranslation>{formatWhen(item.startedAt)}</Text>
                                        </View>
                                        <View style={styles.timeCol}>
                                            <Text style={styles.timeLabel}>Ended</Text>
                                            <Text style={styles.timeValue} disableTranslation>
                                                {live ? 'Still watching' : formatWhen(item.endedAt || item.startedAt)}
                                            </Text>
                                        </View>
                                    </View>
                                </View>
                            );
                        }}
                    />
                )}
            </View>
        </View>
    );
}

function FilterChip({ label, on, onPress, keepEnglish = false }) {
    return (
        <TouchableOpacity style={[styles.chip, on && styles.chipOn]} onPress={onPress}>
            <Text style={[styles.chipText, on && styles.chipTextOn]} numberOfLines={1} disableTranslation={keepEnglish}>{label}</Text>
        </TouchableOpacity>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: '#09091A' },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        paddingHorizontal: 16,
        paddingVertical: 12,
        gap: 10,
    },
    backBtn: {
        width: 36,
        height: 36,
        borderRadius: 18,
        backgroundColor: 'rgba(255,255,255,0.08)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    headerText: { flex: 1 },
    titleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    title: {
        color: '#fff',
        fontSize: 20,
        fontFamily: CF.bold,
        flexGrow: 1,
        flexShrink: 1,
    },
    subtitle: {
        color: 'rgba(255,255,255,0.38)',
        fontSize: 12,
        fontFamily: CF.regular,
        marginTop: 3,
    },
    filters: {
        gap: 8,
        paddingBottom: 8,
    },
    chips: {
        paddingHorizontal: 16,
        gap: 8,
    },
    chip: {
        paddingHorizontal: 12,
        paddingVertical: 7,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    chipOn: {
        backgroundColor: 'rgba(137,71,202,0.28)',
        borderColor: '#8947ca',
    },
    chipText: {
        color: 'rgba(255,255,255,0.55)',
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    chipTextOn: {
        color: '#fff',
    },
    list: {
        paddingHorizontal: 16,
        paddingTop: 6,
        paddingBottom: 24,
        gap: 10,
    },
    emptyWrap: {
        flexGrow: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 32,
    },
    empty: {
        color: 'rgba(255,255,255,0.45)',
        fontSize: 14,
        fontFamily: CF.regular,
        textAlign: 'center',
    },
    card: {
        backgroundColor: 'rgba(255,255,255,0.05)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
        borderRadius: 16,
        padding: 14,
        gap: 12,
    },
    cardTop: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 12,
    },
    cardIdentity: {
        flex: 1,
        gap: 2,
    },
    camera: {
        color: '#fff',
        fontSize: 16,
        fontFamily: CF.semibold,
    },
    name: {
        color: '#fff',
        fontSize: 15,
        fontFamily: CF.semibold,
    },
    device: {
        color: 'rgba(255,255,255,0.45)',
        fontSize: 12,
        fontFamily: CF.regular,
    },
    pill: {
        backgroundColor: 'rgba(137,71,202,0.22)',
        borderRadius: 999,
        paddingHorizontal: 10,
        paddingVertical: 5,
    },
    pillLive: {
        backgroundColor: 'rgba(76,175,80,0.18)',
    },
    pillText: {
        color: '#d7b4ff',
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    pillTextLive: {
        color: '#8BE08F',
    },
    timeLine: {
        flexDirection: 'row',
        gap: 12,
        paddingTop: 10,
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.06)',
    },
    timeCol: {
        flex: 1,
        gap: 3,
    },
    timeLabel: {
        color: 'rgba(255,255,255,0.38)',
        fontSize: 11,
        fontFamily: CF.medium,
        letterSpacing: 0.4,
        textTransform: 'uppercase',
    },
    timeValue: {
        color: 'rgba(255,255,255,0.9)',
        fontSize: 13,
        fontFamily: CF.regular,
    },
});
