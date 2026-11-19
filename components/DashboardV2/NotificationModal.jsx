import React, { memo, useCallback, useEffect, useState } from 'react';
import {
    View, Text, StyleSheet, Modal, TouchableOpacity,
    ScrollView, Pressable,
} from 'react-native';
import { X, Bell } from 'lucide-react-native';
import { Heading } from '../../utils/typography';

const LEVEL_COLOR = {
    red: '#ff3b30',
    yellow: '#ffcc00',
    green: '#34c759',
};

function getLevel(notification) {
    const level = String(notification.level || '').toLowerCase();
    if (level === 'red' || level === 'yellow' || level === 'green') return level;
    const cat = String(notification.category || '').toLowerCase();
    if (cat === 'security' || cat === 'intrusion') return 'red';
    if (cat === 'garage' || cat === 'activity' || cat === 'energy') return 'green';
    return 'yellow';
}

function formatTime(ts) {
    if (!ts) return '';
    // Accept both ISO string and numeric timestamp
    const ms  = typeof ts === 'number' ? ts : new Date(ts).getTime();
    const now = Date.now();
    const diff = Math.floor((now - ms) / 1000);
    if (diff < 60)   return `${diff}s ago`;
    if (diff < 3600) return `${Math.floor(diff / 60)} min ago`;
    if (diff < 86400) {
        const h = Math.floor(diff / 3600);
        return `${h} hr ago`;
    }
    // Older — show date + time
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

function NotificationItem({ item, onIgnore }) {
    const level = getLevel(item);
    const color = LEVEL_COLOR[level];

    return (
        <View style={styles.item}>
            <View style={[styles.levelDot, { backgroundColor: color }]} />

            <View style={styles.itemText}>
                <Text style={styles.itemTitle} numberOfLines={1}>{item.title}</Text>
                <Text style={styles.itemBody} numberOfLines={2}>{item.body}</Text>
                <Text style={styles.itemTime}>{formatTime(item.timestamp)}</Text>
                <QuietChoices entityId={item.entity_id} onIgnore={onIgnore} />
            </View>

            {item.unread && <View style={styles.unreadDot} />}
        </View>
    );
}

function NotificationModal({ visible, notifications = [], onClose, onClearAll, onOpen, onIgnore }) {
    const handleClearAll = useCallback(() => {
        if (onClearAll) onClearAll();
    }, [onClearAll]);

    // Refresh from server whenever the modal opens
    useEffect(() => {
        if (visible && onOpen) onOpen();
    }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

    return (
        <Modal
            visible={visible}
            transparent
            animationType="fade"
            statusBarTranslucent
            onRequestClose={onClose}
        >
            {/* Dim backdrop — tap to close */}
            <Pressable style={styles.backdrop} onPress={onClose} />

            {/* Floating card — drops from top of screen below status bar */}
            <View style={styles.panelWrapper} pointerEvents="box-none">
                <View style={styles.panel}>
                    {/* Header row */}
                    <View style={styles.header}>
                        <Text style={styles.headerTitle}>Notifications</Text>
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

                    {/* List */}
                    {notifications.length === 0 ? (
                        <View style={styles.empty}>
                            <Bell size={32} color="rgba(237,237,245,0.2)" />
                            <Text style={styles.emptyText}>No notifications</Text>
                        </View>
                    ) : (
                        <ScrollView
                            showsVerticalScrollIndicator={false}
                            contentContainerStyle={styles.list}
                        >
                            {notifications.map((n, idx) => (
                                <React.Fragment key={n.id || idx}>
                                    <NotificationItem item={n} onIgnore={onIgnore} />
                                    {idx < notifications.length - 1 && <View style={styles.separator} />}
                                </React.Fragment>
                            ))}
                        </ScrollView>
                    )}
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    // ── Backdrop ──
    backdrop: {
        ...StyleSheet.absoluteFillObject,
        backgroundColor: 'rgba(0,0,0,0.45)',
    },
    // ── Panel ──
    panelWrapper: {
        position: 'absolute',
        top: 54,          // just below the status bar — same as designer
        left: 0,
        right: 0,
        maxHeight: '78%',
        paddingHorizontal: 14,
    },
    panel: {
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
    // ── Header ──
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        paddingHorizontal: 20,
        paddingTop: 20,
        paddingBottom: 14,
    },
    headerTitle: {
        ...Heading.md17,
        color: '#ededf5',
        letterSpacing: -0.2,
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
    // ── List ──
    list: {
        paddingHorizontal: 16,
        paddingBottom: 18,
    },
    item: {
        flexDirection: 'row',
        alignItems: 'flex-start',
        paddingVertical: 13,
        gap: 13,
    },
    levelDot: {
        width: 14,
        height: 14,
        borderRadius: 7,
        marginTop: 3,
        flexShrink: 0,
    },
    iconOrb: {
        width: 42,
        height: 42,
        borderRadius: 13,
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
    },
    itemText: {
        flex: 1,
        gap: 3,
    },
    itemTitle: {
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
    itemTime: {
        fontSize: 11,
        color: 'rgba(237,237,245,0.28)',
        marginTop: 1,
    },
    quietRow: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        marginTop: 8,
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
        marginLeft: 27,   // aligns with text, skips the level dot
    },
    // ── Empty ──
    empty: {
        alignItems: 'center',
        justifyContent: 'center',
        paddingVertical: 44,
        gap: 10,
    },
    emptyText: {
        fontSize: 13,
        color: 'rgba(237,237,245,0.3)',
    },
});

export default memo(NotificationModal);
