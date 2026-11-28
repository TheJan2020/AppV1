import React, { memo, useCallback, useEffect, useMemo, useState } from 'react';
import {
    View, Text, TextInput, StyleSheet, Modal, TouchableOpacity,
    ScrollView, Pressable,
} from 'react-native';
import { X, Bell, Search, ChevronLeft, ChevronRight } from 'lucide-react-native';
import { Heading } from '../../utils/typography';

const PAGE_SIZE = 8;

const TYPE_LABEL = {
    intrusion: 'Security',
    security: 'Security',
    alert: 'Security',
    door: 'Doors',
    lock: 'Locks',
    garage: 'Garage',
    shutter: 'Shutters',
    light: 'Lights',
    switch: 'Switches',
    activity: 'Devices',
    scene: 'Scenes',
    climate: 'Climate',
    energy: 'Power',
    camera: 'Cameras',
    offline: 'Connection',
    default: 'Other',
};

function typeLabel(category) {
    const key = String(category || 'default').toLowerCase();
    return TYPE_LABEL[key] || 'Other';
}

function formatTime(ts) {
    if (!ts) return '';
    const ms  = typeof ts === 'number' ? ts : new Date(ts).getTime();
    const now = Date.now();
    const diff = Math.floor((now - ms) / 1000);
    if (diff < 60)   return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) {
        const h = Math.floor(diff / 3600);
        return `${h} hr ago`;
    }
    const d = new Date(ms);
    const hh = d.getHours();
    const mm = d.getMinutes().toString().padStart(2, '0');
    const ampm = hh >= 12 ? 'PM' : 'AM';
    return `${hh % 12 || 12}:${mm} ${ampm}`;
}

const QUIET_FOR = [
    { id: 'day', label: 'Day' },
    { id: 'week', label: 'Week' },
    { id: 'month', label: 'Month' },
];

export function QuietChoices({ entityId, onIgnore, compact = false }) {
    const [picked, setPicked] = useState('');
    const [busy, setBusy] = useState(false);
    if (!entityId || !onIgnore) return null;
    if (picked) {
        const label = QUIET_FOR.find((item) => item.id === picked)?.label || 'Quiet';
        return <Text style={styles.quietDone}>Quiet for a {label.toLowerCase()}</Text>;
    }
    return (
        <View style={[styles.quietRow, compact && styles.quietRowCompact]}>
            <Text style={styles.quietLabel}>Quiet</Text>
            {QUIET_FOR.map((item) => (
                <TouchableOpacity
                    key={item.id}
                    style={styles.quietChip}
                    disabled={busy}
                    onPress={async () => {
                        setBusy(true);
                        try {
                            const ok = await onIgnore(entityId, item.id);
                            if (ok !== false) setPicked(item.id);
                        } finally {
                            setBusy(false);
                        }
                    }}
                >
                    <Text style={styles.quietChipText}>{item.label}</Text>
                </TouchableOpacity>
            ))}
        </View>
    );
}

function isAlertItem(item) {
    const kind = String(item.kind || '').toLowerCase();
    if (kind === 'alert') return true;
    if (kind === 'notification') return false;
    const category = String(item.category || '').toLowerCase();
    return category === 'intrusion' || category === 'security' || category === 'alert';
}

function NotificationItem({ item, onIgnore, showDot }) {
    return (
        <View style={styles.item}>
            {showDot ? <View style={styles.levelDot} /> : <View style={styles.levelSpacer} />}
            <View style={styles.itemText}>
                <View style={styles.itemTop}>
                    <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                    <Text style={styles.itemTime}>{formatTime(item.timestamp)}</Text>
                </View>
                {!!item.body && <Text style={styles.itemBody} numberOfLines={2}>{item.body}</Text>}
                <Text style={styles.itemType}>{typeLabel(item.category)}</Text>
                <QuietChoices entityId={item.entity_id} onIgnore={onIgnore} />
            </View>
            {item.unread && <View style={styles.unreadDot} />}
        </View>
    );
}

function NotificationModal({ visible, notifications = [], onClose, onClearAll, onOpen, onIgnore }) {
    const [tab, setTab] = useState('alerts');
    const [query, setQuery] = useState('');
    const [page, setPage] = useState(0);

    const alerts = useMemo(() => notifications.filter(isAlertItem), [notifications]);
    const notices = useMemo(() => notifications.filter((item) => !isAlertItem(item)), [notifications]);
    const shown = tab === 'alerts' ? alerts : notices;

    const filtered = useMemo(() => {
        const q = query.trim().toLowerCase();
        if (!q) return shown;
        return shown.filter((item) => `${item.title} ${item.body} ${item.entity_id || ''}`.toLowerCase().includes(q));
    }, [shown, query]);

    const pageCount = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
    const safePage = Math.min(page, pageCount - 1);
    const start = safePage * PAGE_SIZE;
    const pageItems = filtered.slice(start, start + PAGE_SIZE);

    useEffect(() => { setPage(0); }, [tab, query]);

    const handleClearAll = useCallback(() => {
        if (onClearAll) onClearAll();
    }, [onClearAll]);

    useEffect(() => {
        if (visible && onOpen) onOpen();
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    function pickTab(next) {
        setTab(next);
        setPage(0);
    }

    const rangeLabel = filtered.length === 0
        ? '0'
        : `${start + 1}–${Math.min(start + PAGE_SIZE, filtered.length)} of ${filtered.length}`;

    return (
        <Modal
            visible={visible}
            transparent
            animationType="fade"
            statusBarTranslucent
            onRequestClose={onClose}
        >
            <Pressable style={styles.backdrop} onPress={onClose} />

            <View style={styles.panelWrapper} pointerEvents="box-none">
                <View style={styles.panel}>
                    <View style={styles.header}>
                        <View style={styles.headerTitleRow}>
                            {tab === 'alerts' && <View style={styles.headerDot} />}
                            <Text style={styles.headerTitle}>{tab === 'alerts' ? 'Alerts' : 'Notifications'}</Text>
                        </View>
                        <View style={styles.headerRight}>
                            {notifications.length > 0 && (
                                <TouchableOpacity onPress={handleClearAll} activeOpacity={0.7}>
                                    <Text style={styles.clearText}>Clear all</Text>
                                </TouchableOpacity>
                            )}
                            <TouchableOpacity onPress={onClose} activeOpacity={0.7} style={styles.closeBtn}>
                                <X size={14} color="rgba(237,237,245,0.75)" />
                            </TouchableOpacity>
                        </View>
                    </View>

                    <View style={styles.tabs}>
                        <TouchableOpacity
                            style={[styles.tab, tab === 'alerts' && styles.tabOn]}
                            onPress={() => pickTab('alerts')}
                            activeOpacity={0.7}
                        >
                            <View style={styles.tabInner}>
                                <View style={styles.tabDot} />
                                <Text style={[styles.tabText, tab === 'alerts' && styles.tabTextOn]}>Alerts</Text>
                                <Text style={[styles.tabCount, tab === 'alerts' && styles.tabCountOn]}>{alerts.length}</Text>
                            </View>
                        </TouchableOpacity>
                        <TouchableOpacity
                            style={[styles.tab, tab === 'notifications' && styles.tabOn]}
                            onPress={() => pickTab('notifications')}
                            activeOpacity={0.7}
                        >
                            <View style={styles.tabInner}>
                                <Text style={[styles.tabText, tab === 'notifications' && styles.tabTextOn]}>Notifications</Text>
                                <Text style={[styles.tabCount, tab === 'notifications' && styles.tabCountOn]}>{notices.length}</Text>
                            </View>
                        </TouchableOpacity>
                    </View>

                    <View style={styles.searchWrap}>
                        <Search size={15} color="rgba(237,237,245,0.4)" />
                        <TextInput
                            value={query}
                            onChangeText={setQuery}
                            placeholder="Search"
                            placeholderTextColor="rgba(237,237,245,0.35)"
                            style={styles.search}
                            autoCorrect={false}
                            autoCapitalize="none"
                            clearButtonMode="while-editing"
                        />
                    </View>

                    {pageItems.length === 0 ? (
                        <View style={styles.empty}>
                            <Bell size={32} color="rgba(237,237,245,0.2)" />
                            <Text style={styles.emptyText}>
                                {shown.length === 0
                                    ? (tab === 'alerts' ? 'No alerts' : 'No notifications')
                                    : 'Nothing matches'}
                            </Text>
                        </View>
                    ) : (
                        <ScrollView
                            style={styles.listScroll}
                            showsVerticalScrollIndicator={false}
                            contentContainerStyle={styles.list}
                            keyboardShouldPersistTaps="handled"
                        >
                            {pageItems.map((n, idx) => (
                                <React.Fragment key={n.id || `${start}-${idx}`}>
                                    <NotificationItem item={n} onIgnore={onIgnore} showDot={tab === 'alerts'} />
                                    {idx < pageItems.length - 1 && <View style={styles.separator} />}
                                </React.Fragment>
                            ))}
                        </ScrollView>
                    )}

                    <View style={styles.pager}>
                        <TouchableOpacity
                            style={[styles.pageBtn, safePage === 0 && styles.pageBtnOff]}
                            disabled={safePage === 0}
                            onPress={() => setPage((current) => Math.max(0, current - 1))}
                            activeOpacity={0.7}
                        >
                            <ChevronLeft size={16} color={safePage === 0 ? 'rgba(237,237,245,0.25)' : '#ededf5'} />
                            <Text style={[styles.pageBtnText, safePage === 0 && styles.pageBtnTextOff]}>Previous</Text>
                        </TouchableOpacity>
                        <Text style={styles.pageLabel}>{rangeLabel}</Text>
                        <TouchableOpacity
                            style={[styles.pageBtn, safePage >= pageCount - 1 && styles.pageBtnOff]}
                            disabled={safePage >= pageCount - 1}
                            onPress={() => setPage((current) => Math.min(pageCount - 1, current + 1))}
                            activeOpacity={0.7}
                        >
                            <Text style={[styles.pageBtnText, safePage >= pageCount - 1 && styles.pageBtnTextOff]}>Next</Text>
                            <ChevronRight size={16} color={safePage >= pageCount - 1 ? 'rgba(237,237,245,0.25)' : '#ededf5'} />
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    panelWrapper: {
        position: 'absolute',
        top: 54,
        left: 0,
        right: 0,
        bottom: 24,
        paddingHorizontal: 14,
    },
    panel: {
        flex: 1,
        borderRadius: 22,
        backgroundColor: '#12121e',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.07)',
        shadowColor: '#000',
        shadowOffset: { width: 0, height: 12 },
        shadowOpacity: 0.55,
        shadowRadius: 28,
        elevation: 20,
        overflow: 'hidden',
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingTop: 18,
        paddingBottom: 12,
    },
    headerTitleRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    headerDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        backgroundColor: '#ff3b30',
    },
    headerTitle: {
        ...Heading.md17,
        color: '#ededf5',
        letterSpacing: -0.2,
    },
    tabs: {
        flexDirection: 'row',
        gap: 8,
        paddingHorizontal: 16,
        paddingBottom: 10,
    },
    tab: {
        borderRadius: 999,
        paddingHorizontal: 12,
        paddingVertical: 7,
        backgroundColor: 'rgba(255,255,255,0.06)',
    },
    tabOn: {
        backgroundColor: '#ededf5',
    },
    tabInner: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
    },
    tabDot: {
        width: 7,
        height: 7,
        borderRadius: 4,
        backgroundColor: '#ff3b30',
    },
    tabText: {
        fontSize: 13,
        color: 'rgba(237,237,245,0.7)',
        fontWeight: '600',
    },
    tabTextOn: {
        color: '#12121e',
    },
    tabCount: {
        fontSize: 12,
        color: 'rgba(237,237,245,0.4)',
        fontWeight: '600',
    },
    tabCountOn: {
        color: 'rgba(18,18,30,0.45)',
    },
    headerRight: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
    },
    clearText: {
        fontSize: 13,
        color: 'rgba(237,237,245,0.4)',
        fontWeight: '500',
    },
    closeBtn: {
        width: 26,
        height: 26,
        borderRadius: 13,
        backgroundColor: 'rgba(255,255,255,0.09)',
        alignItems: 'center',
        justifyContent: 'center',
    },
    searchWrap: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        marginHorizontal: 16,
        marginBottom: 10,
        paddingHorizontal: 12,
        height: 40,
        borderRadius: 12,
        backgroundColor: 'rgba(255,255,255,0.06)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.08)',
    },
    search: {
        flex: 1,
        color: '#ededf5',
        fontSize: 14,
        paddingVertical: 0,
    },
    listScroll: {
        flex: 1,
    },
    list: {
        paddingHorizontal: 16,
        paddingBottom: 8,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: 12,
        gap: 10,
    },
    levelDot: {
        width: 10,
        height: 10,
        borderRadius: 5,
        marginTop: 4,
        flexShrink: 0,
        backgroundColor: '#ff3b30',
    },
    levelSpacer: {
        width: 10,
        marginTop: 4,
        flexShrink: 0,
    },
    itemText: {
        flex: 1,
        gap: 3,
    },
    itemTop: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
    },
    itemTitle: {
        flex: 1,
        fontSize: 14,
        fontWeight: '600',
        color: '#ededf5',
        letterSpacing: -0.1,
    },
    itemBody: {
        fontSize: 12.5,
        color: 'rgba(237,237,245,0.5)',
        lineHeight: 17,
    },
    itemType: {
        fontSize: 11,
        color: 'rgba(237,237,245,0.35)',
    },
    itemTime: {
        fontSize: 11,
        color: 'rgba(237,237,245,0.28)',
    },
    quietRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 6,
    },
    quietRowCompact: {
        justifyContent: 'center',
        marginTop: 16,
    },
    quietLabel: {
        fontSize: 11,
        color: 'rgba(237,237,245,0.45)',
        marginRight: 2,
    },
    quietChip: {
        paddingHorizontal: 10,
        paddingVertical: 5,
        borderRadius: 999,
        backgroundColor: 'rgba(255,255,255,0.08)',
    },
    quietChipText: {
        fontSize: 12,
        fontWeight: '600',
        color: '#ededf5',
    },
    quietDone: {
        marginTop: 8,
        fontSize: 12,
        color: '#ffcc00',
    },
    unreadDot: {
        width: 7,
        height: 7,
        borderRadius: 3.5,
        backgroundColor: '#832ea9',
        marginTop: 5,
        flexShrink: 0,
    },
    separator: {
        height: StyleSheet.hairlineWidth,
        backgroundColor: 'rgba(255,255,255,0.07)',
        marginLeft: 20,
    },
    empty: {
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 44,
        gap: 10,
    },
    emptyText: {
        fontSize: 13,
        color: 'rgba(237,237,245,0.3)',
    },
    pager: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderTopWidth: StyleSheet.hairlineWidth,
        borderTopColor: 'rgba(255,255,255,0.08)',
    },
    pageBtn: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingHorizontal: 8,
        paddingVertical: 6,
    },
    pageBtnOff: {
        opacity: 1,
    },
    pageBtnText: {
        fontSize: 13,
        fontWeight: '600',
        color: '#ededf5',
    },
    pageBtnTextOff: {
        color: 'rgba(237,237,245,0.25)',
    },
    pageLabel: {
        fontSize: 12,
        color: 'rgba(237,237,245,0.45)',
    },
});

export default memo(NotificationModal);
