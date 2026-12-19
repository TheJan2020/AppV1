import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    View, Text, StyleSheet, TouchableOpacity, ActivityIndicator, AppState, BackHandler, Platform, Dimensions,
} from 'react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Phone, PhoneOff, LockOpen } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { CF } from '../../utils/typography';
import AuthedCameraImage from './AuthedCameraImage';
import HaCameraView from './HaCameraView';
import {
    adminToWsUrl,
    answerIntercomCall,
    declineIntercomCall,
    fetchIntercomCall,
    fetchIntercomClient,
    hangupIntercomCall,
    readIntercomMessage,
} from '../../services/intercom';
import IntercomCall from '../../modules/expo-intercom-call';
import { getIntercomUnlockService } from '../../services/intercomHaBridge';
import {
    releaseAudioPlayer,
    releaseCallAudio,
    requestRecordingPermissionsAsync,
    routeCallAudioToSpeaker,
    startIntercomRingtone,
} from '../../services/expoAudio';
import { setIntercomLineStatus } from '../../services/intercomLineStatus';

const KEEP_AWAKE = 'intercom-call';

function officeAudioUrl(adminUrl, audioId) {
    const clean = String(adminUrl || '').replace(/\/+$/, '');
    if (!clean || !audioId) return '';
    return `${clean.replace(/^https/i, 'wss').replace(/^http(?!s)/i, 'ws')}/ws/intercom-audio?id=${encodeURIComponent(audioId)}`;
}

function callSig(call) {
    if (!call) return '';
    return [call.callId, call.status, call.answeredByUserId, call.answeredByName, call.audioId, call._gone ? 1 : 0].join('|');
}

function applyEvent(prev, payload) {
    const next = payload?.call;
    if (!next) {
        if (payload?.event === 'ended' && prev) return { ...prev, status: 'ended', _gone: true };
        return prev;
    }
    if (next.status === 'ended') return { ...next, _gone: true };
    return next;
}

function IntercomCallModal({
    adminUrl,
    userId,
    userName,
    callService,
    token,
}) {
    const insets = useSafeAreaInsets();
    const [call, setCall] = useState(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState('');
    const [statusText, setStatusText] = useState('');
    const [listen, setListen] = useState(null);
    const [audioLive, setAudioLive] = useState(false);
    const [intercomOn, setIntercomOn] = useState(false);
    const [liveFailed, setLiveFailed] = useState(false);
    const wsRef = useRef(null);
    const dismissedRef = useRef('');
    const callStatusRef = useRef('');
    const callRef = useRef(null);
    const userIdRef = useRef(userId);
    const intercomOnRef = useRef(false);
    const handleAnswerRef = useRef(async () => {});
    const handleDeclineRef = useRef(async () => {});
    const handleHangupRef = useRef(async () => {});
    const ringPlayerRef = useRef(null);
    const nativeAnsweredRef = useRef('');
    const pendingAudioRef = useRef('');
    const hearAudioRef = useRef(false);
    const audioLiveRef = useRef(false);
    userIdRef.current = userId;
    intercomOnRef.current = intercomOn;

    const dismissIntercomNotifications = () => {
        try {
            const Notifications = require('expo-notifications');
            Notifications.getPresentedNotificationsAsync?.().then((list) => {
                (list || []).forEach((item) => {
                    if (item?.request?.content?.data?.type !== 'intercom') return;
                    Notifications.dismissNotificationAsync(item.request.identifier).catch(() => {});
                });
            }).catch(() => {});
        } catch { /* notifications module is optional in Expo Go */ }
    };

    const startOfficeAudio = (audioId, hear = true) => {
        const id = String(audioId || '');
        if (!id) return;
        if (hear) hearAudioRef.current = true;
        pendingAudioRef.current = id;
        const url = officeAudioUrl(adminUrl, id);
        if (!url) return;
        if (!hear) {
            IntercomCall.prepareBridgeAudio(url);
            return;
        }
        if (IntercomCall.startBridgeAudio(url)) {
            audioLiveRef.current = true;
            setAudioLive(true);
            setStatusText('Talk to the visitor');
        }
    };

    const stopOfficeAudio = () => {
        pendingAudioRef.current = '';
        hearAudioRef.current = false;
        audioLiveRef.current = false;
        setAudioLive(false);
        try { IntercomCall.stopBridgeAudio(); } catch { /* native audio missing in Expo Go */ }
    };

    const stopAllRinging = useCallback(() => {
        releaseAudioPlayer(ringPlayerRef.current);
        ringPlayerRef.current = null;
    }, []);

    const mine = !!(call && userId && String(call.answeredByUserId) === String(userId));
    const visible = !!(call && call.status !== 'ended' && !call._gone && (
        call.status === 'ringing' || mine
    ));
    callStatusRef.current = call?.status || '';
    callRef.current = call;

    const unlockEntity = call?.unlockEntityId || listen?.unlockEntityId || '';

    const snapshotUrl = useMemo(() => {
        if (!adminUrl) return '';
        const base = adminUrl.replace(/\/+$/, '');
        if (call?.doorCamera || listen?.doorCamera) {
            return `${base}/api/intercom/snapshot`;
        }
        const cam = call?.cameraId || listen?.cameraId;
        if (cam) {
            const id = encodeURIComponent(String(cam).replace(/^camera\./, ''));
            return `${base}/api/ha-camera/${id}`;
        }
        if (call?.cameraReady || listen?.cameraReady) {
            return `${base}/api/intercom/snapshot`;
        }
        return '';
    }, [adminUrl, call?.cameraId, call?.cameraReady, call?.doorCamera, listen?.cameraId, listen?.cameraReady, listen?.doorCamera]);

    const liveUrl = useMemo(() => {
        if (!adminUrl) return '';
        const door = !!(call?.doorCamera || listen?.doorCamera);
        const cam = call?.cameraId || listen?.cameraId;
        const ready = !!(call?.cameraReady || listen?.cameraReady);
        if (!door && !cam && !ready) return '';
        return `${adminUrl.replace(/\/+$/, '')}/api/intercom/live`;
    }, [adminUrl, call?.cameraId, call?.cameraReady, call?.doorCamera, listen?.cameraId, listen?.cameraReady, listen?.doorCamera]);

    useEffect(() => {
        setLiveFailed(false);
    }, [call?.callId, liveUrl]);

    const ingest = useCallback((payload) => {
        if (!payload) return;
        if (!intercomOnRef.current && (payload.event === 'ringing' || payload.call?.status === 'ringing' || payload.call?.status === 'answered')) {
            if (!payload.call?.callId) return;
            intercomOnRef.current = true;
        }
        const run = () => {
            const next = payload.call;
            if (next?.status === 'ringing' && dismissedRef.current && dismissedRef.current === next.callId) {
                return;
            }
            if (payload.event === 'answered' && next && userId
                && next.answeredByUserId
                && String(next.answeredByUserId) !== String(userId)
                && dismissedRef.current !== next.callId
                && !audioLiveRef.current) {
                const who = next.answeredByName || 'Someone';
                setNotice(`${who} picked up the call`);
                IntercomCall.endCall('answered');
                stopOfficeAudio();
                setTimeout(() => setNotice(''), 4000);
            }
            setCall((prev) => {
                const applied = applyEvent(prev, payload);
                return callSig(prev) === callSig(applied) ? prev : applied;
            });
            if ((next?.status === 'ringing' || next?.status === 'answered') && next?.audioId) {
                const mineNow = next.status === 'answered'
                    && userId
                    && String(next.answeredByUserId || '') === String(userId);
                if (next.status === 'ringing' || mineNow) {
                    startOfficeAudio(next.audioId, !!mineNow);
                }
            }
            if (payload.event === 'ended') {
                stopOfficeAudio();
                IntercomCall.endCall();
                setTimeout(() => setCall(null), 1200);
            }
        };
        setTimeout(run, 0);
    }, [adminUrl, userId]);

    useEffect(() => {
        if (!adminUrl) {
            setIntercomOn(false);
            setListen(null);
            setIntercomLineStatus({ level: 'off' });
            return undefined;
        }
        let cancelled = false;
        intercomOnRef.current = false;
        setIntercomOn(false);
        setListen(null);
        setIntercomLineStatus({ level: 'off' });
        const pull = () => {
            fetchIntercomClient(adminUrl, userIdRef.current).then((data) => {
                if (cancelled) return;
                if (!data?.enabled) {
                    intercomOnRef.current = false;
                    setIntercomOn(false);
                    setListen(null);
                    setIntercomLineStatus({ level: 'off' });
                    setCall((prev) => (prev?.status === 'ringing' ? null : prev));
                    return;
                }
                intercomOnRef.current = true;
                setIntercomOn(true);
                setListen({
                    cameraId: data.public?.camera_id,
                    cameraReady: !!data.public?.camera_ready,
                    doorCamera: !!data.public?.door_camera,
                    unlockEntityId: data.public?.unlock_entity_id,
                    label: data.public?.label || 'Front door',
                });
                setIntercomLineStatus({
                    level: 'connected',
                    title: 'Door line ready',
                    detail: 'This house server is listening for the door. Open the app to answer.',
                });
            }).catch(() => {
                if (!cancelled) {
                    intercomOnRef.current = false;
                    setIntercomOn(false);
                    setListen(null);
                    setIntercomLineStatus({ level: 'error', title: 'Door line error', detail: 'Could not reach the house intercom.' });
                }
            });
        };
        pull();
        const retry = setInterval(pull, 20000);
        return () => {
            cancelled = true;
            clearInterval(retry);
        };
    }, [adminUrl, userId]);

    const ingestRef = useRef(ingest);
    ingestRef.current = ingest;

    useEffect(() => {
        if (!adminUrl) return undefined;
        let cancelled = false;
        let ping;
        let heartbeat;

        const connect = () => {
            const base = adminToWsUrl(adminUrl);
            const url = userIdRef.current
                ? `${base}?userId=${encodeURIComponent(userIdRef.current)}`
                : base;
            if (!url) return;
            try {
                const ws = new WebSocket(url);
                wsRef.current = ws;
                ws.onopen = () => {
                    if (heartbeat) clearInterval(heartbeat);
                    heartbeat = setInterval(() => {
                        try {
                            if (ws.readyState === 1) ws.send('{"type":"ping"}');
                        } catch { /* ignore */ }
                    }, 20000);
                };
                ws.onmessage = (ev) => {
                    const payload = readIntercomMessage(ev.data);
                    if (payload) ingestRef.current(payload);
                };
                ws.onclose = () => {
                    if (heartbeat) clearInterval(heartbeat);
                    if (!cancelled) ping = setTimeout(connect, 2500);
                };
                ws.onerror = () => {
                    try { ws.close(); } catch { /* ignore */ }
                };
            } catch {
                ping = setTimeout(connect, 2500);
            }
        };

        connect();
        fetchIntercomCall(adminUrl, userIdRef.current).then((data) => {
            if (cancelled || !data?.call) return;
            ingestRef.current({ event: data.call.status, call: data.call });
        }).catch(() => {});
        const poll = setInterval(() => {
            fetchIntercomCall(adminUrl, userIdRef.current).then((data) => {
                if (cancelled) return;
                if (data?.call) {
                    ingestRef.current({ event: data.call.status, call: data.call });
                } else if (data?.ok && callStatusRef.current === 'ringing') {
                    setCall(null);
                    IntercomCall.endCall();
                }
            }).catch(() => {});
        }, 1500);

        return () => {
            cancelled = true;
            clearInterval(poll);
            if (ping) clearTimeout(ping);
            if (heartbeat) clearInterval(heartbeat);
            try { wsRef.current?.close(); } catch { /* ignore */ }
        };
    }, [adminUrl, userId]);

    useEffect(() => {
        if (!adminUrl) return undefined;
        const onChange = (next) => {
            if (next !== 'active') return;
            fetchIntercomCall(adminUrl, userIdRef.current).then((data) => {
                if (data?.call) ingestRef.current({ event: data.call.status, call: data.call });
            }).catch(() => {});
        };
        const sub = AppState.addEventListener('change', onChange);
        return () => sub.remove();
    }, [adminUrl]);

    const ringing = call?.status === 'ringing';

    useEffect(() => {
        if (visible) activateKeepAwakeAsync(KEEP_AWAKE).catch(() => {});
        else deactivateKeepAwake(KEEP_AWAKE);
        return () => deactivateKeepAwake(KEEP_AWAKE);
    }, [visible]);

    const wasOnCall = useRef(false);
    useEffect(() => {
        if (wasOnCall.current && !visible) {
            stopOfficeAudio();
            releaseCallAudio().catch(() => {});
        }
        wasOnCall.current = visible;
    }, [visible]);

    useEffect(() => {
        if (!intercomOn) return undefined;
        requestRecordingPermissionsAsync().catch(() => {});
        return undefined;
    }, [intercomOn]);

    useEffect(() => {
        if (!audioLive) return undefined;
        stopAllRinging();
        routeCallAudioToSpeaker().catch(() => {});
        return undefined;
    }, [audioLive, stopAllRinging]);

    useEffect(() => {
        if (!ringing) return undefined;
        let cancelled = false;
        const nativeIos = IntercomCall.isAvailable() && Platform.OS === 'ios';
        if (!nativeIos) {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        }
        const buzz = nativeIos ? null : setInterval(() => {
            Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        }, 1800);
        if (!nativeIos) {
            startIntercomRingtone().then((p) => {
                if (cancelled) {
                    releaseAudioPlayer(p);
                    return;
                }
                ringPlayerRef.current = p;
            }).catch((err) => {
                console.warn('[Intercom] ringtone', err?.message || err);
            });
        }
        const lockedOrBackground = AppState.currentState !== 'active';
        if (IntercomCall.isAvailable() && lockedOrBackground) {
            IntercomCall.reportIncoming(call?.callId || '', call?.label || 'Front door', call?.audioId || '');
        }
        return () => {
            cancelled = true;
            if (buzz) clearInterval(buzz);
            stopAllRinging();
        };
    }, [ringing, call?.callId, call?.label, call?.audioId, stopAllRinging]);

    const handleAnswer = async (fromCall) => {
        const active = fromCall || callRef.current;
        if (!active || busy) return;
        setBusy(true);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        setStatusText('Joining the door line…');
        stopAllRinging();
        dismissIntercomNotifications();
        routeCallAudioToSpeaker().catch(() => {});
        const earlyId = String(active?.audioId || pendingAudioRef.current || '');
        if (earlyId) startOfficeAudio(earlyId, true);
        try {
            let result = await answerIntercomCall(adminUrl, { userId, username: userName });
            if (!result?.call?.audioId) {
                try {
                    const latest = await fetchIntercomCall(adminUrl, userId);
                    if (latest?.call?.audioId) {
                        result = { ...result, ok: result.ok || latest.call.status === 'answered', call: { ...latest.call, ...result.call, audioId: latest.call.audioId } };
                    }
                } catch { /* the answer response is enough when it includes audio */ }
            }
            if (result.ok) {
                ingest({ event: 'answered', call: result.call });
                if (result.call?.audioId) startOfficeAudio(result.call.audioId, true);
            } else {
                stopOfficeAudio();
                setNotice(result.error || 'Could not answer');
                setStatusText(result.error || 'Could not answer');
                if (result.call) ingest({ event: result.call.status, call: result.call });
            }
        } finally {
            setBusy(false);
        }
    };
    handleAnswerRef.current = handleAnswer;

    const handleDecline = async () => {
        dismissedRef.current = callRef.current?.callId || '';
        stopOfficeAudio();
        stopAllRinging();
        IntercomCall.endCall('declined');
        dismissIntercomNotifications();
        setCall(null);
        setStatusText('');
        declineIntercomCall(adminUrl, { userId }).catch(() => {});
    };
    handleDeclineRef.current = handleDecline;

    const handleHangup = async () => {
        setBusy(true);
        stopOfficeAudio();
        stopAllRinging();
        IntercomCall.endCall();
        dismissIntercomNotifications();
        setCall(null);
        setStatusText('');
        try {
            await hangupIntercomCall(adminUrl, 'hangup');
        } finally {
            setBusy(false);
        }
    };
    handleHangupRef.current = handleHangup;

    useEffect(() => {
        if (!adminUrl || !IntercomCall.isAvailable()) return undefined;
        IntercomCall.configure(adminUrl, userId || '', userName || '', token || '');

        const answerFromNative = async (payload) => {
            const callId = String(payload?.callId || '');
            if (callId && nativeAnsweredRef.current === callId) return;
            if (callId) nativeAnsweredRef.current = callId;
            let active = callRef.current;
            if (!active || (callId && active.callId !== callId)) {
                try {
                    const data = await fetchIntercomCall(adminUrl, userId);
                    if (data?.call) {
                        ingestRef.current({ event: data.call.status, call: data.call });
                        active = data.call;
                    }
                } catch { /* use payload */ }
            }
            if (!active || active.status === 'ended') {
                active = {
                    callId: callId || `door-${Date.now()}`,
                    status: 'ringing',
                    label: payload?.label || 'Front door',
                };
                ingestRef.current({ event: 'ringing', call: active });
            }
            await handleAnswerRef.current(active);
        };

        const checkPending = () => {
            const pending = IntercomCall.consumePending();
            if (pending?.action === 'answer') {
                answerFromNative(pending);
            } else if (pending?.action === 'decline') {
                handleDeclineRef.current();
            } else if (pending?.action === 'incoming' && pending.callId) {
                ingestRef.current({
                    event: 'ringing',
                    call: {
                        callId: pending.callId,
                        status: 'ringing',
                        label: pending.label || 'Front door',
                    },
                });
            }
        };

        checkPending();
        const settleTimers = [300, 1000, 2500].map((ms) => setTimeout(checkPending, ms));
        const appStateSub = AppState.addEventListener('change', (state) => {
            if (state === 'active') checkPending();
        });

        const subs = [
            IntercomCall.addListener('onAnswer', answerFromNative),
            IntercomCall.addListener('onDecline', () => handleDeclineRef.current()),
            IntercomCall.addListener('onHangup', () => handleHangupRef.current()),
            IntercomCall.addListener('onIncoming', (payload) => {
                ingestRef.current({
                    event: 'ringing',
                    call: {
                        callId: payload?.callId || `door-${Date.now()}`,
                        status: 'ringing',
                        label: payload?.label || 'Front door',
                    },
                });
            }),
        ];
        return () => {
            settleTimers.forEach(clearTimeout);
            appStateSub.remove();
            subs.forEach((sub) => {
                try { sub?.remove?.(); } catch { /* ignore */ }
            });
        };
    }, [adminUrl, userId, userName, token]);

    useEffect(() => {
        if (!visible) return undefined;
        const onBack = () => {
            if (call?.status === 'ringing') handleDecline();
            else handleHangup();
            return true;
        };
        const sub = BackHandler.addEventListener('hardwareBackPress', onBack);
        return () => sub.remove();
    }, [visible, call?.status]);

    const handleUnlock = () => {
        const unlock = callService || getIntercomUnlockService();
        if (!unlockEntity || !unlock) return;
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
        unlock('lock', 'unlock', { entity_id: unlockEntity });
    };

    const win = Dimensions.get('window');
    const layer = {
        position: 'absolute',
        top: 0,
        left: 0,
        width: win.width,
        height: win.height,
        zIndex: 99999,
        elevation: 99999,
    };

    const screen = (
        <View
            pointerEvents={visible || notice ? 'auto' : 'box-none'}
            style={visible
                ? [layer, styles.callRoot, { paddingTop: insets.top + 20, paddingBottom: insets.bottom + 20 }]
                : [layer, styles.idleRoot]}
        >
            {visible ? (
                <View style={styles.header}>
                    <Text style={styles.kicker}>{ringing ? 'Incoming' : (audioLive ? 'Live' : 'Connecting')}</Text>
                    <Text style={styles.title} numberOfLines={1}>{call?.label || 'Front door'}</Text>
                    <Text style={styles.sub} numberOfLines={2}>
                        {call?.answeredByName && !mine
                            ? `${call.answeredByName} answered`
                            : (statusText || (ringing ? 'Someone is at the door' : (audioLive ? 'Talk to the visitor' : 'Connecting to the door…')))}
                    </Text>
                </View>
            ) : null}

            {visible ? (
                <View style={styles.videoWrap}>
                    <View style={styles.videoStage}>
                        {liveUrl && !liveFailed ? (
                            <HaCameraView
                                url={liveUrl}
                                headers={token ? { Authorization: `Bearer ${token}` } : undefined}
                                contentFit="cover"
                                style={StyleSheet.absoluteFill}
                                onFail={() => setLiveFailed(true)}
                            />
                        ) : snapshotUrl ? (
                            <AuthedCameraImage
                                uri={snapshotUrl}
                                headers={token ? { Authorization: `Bearer ${token}` } : undefined}
                                refreshMs={120}
                                contentFit="cover"
                                style={StyleSheet.absoluteFill}
                            />
                        ) : (
                            <View style={styles.previewEmpty}>
                                <Phone size={40} color="rgba(255,255,255,0.35)" />
                            </View>
                        )}
                    </View>
                </View>
            ) : null}

            {visible ? (
                <View style={styles.actions}>
                    {unlockEntity ? (
                        <View style={styles.action}>
                            <TouchableOpacity style={[styles.round, styles.unlock]} onPress={handleUnlock}>
                                <LockOpen size={26} color="#fff" />
                            </TouchableOpacity>
                            <Text style={styles.roundLabel}>Open</Text>
                        </View>
                    ) : null}
                    {ringing ? (
                        <>
                            <View style={styles.action}>
                                <TouchableOpacity style={[styles.round, styles.decline]} onPress={handleDecline} disabled={busy}>
                                    <PhoneOff size={28} color="#fff" />
                                </TouchableOpacity>
                                <Text style={styles.roundLabel}>Decline</Text>
                            </View>
                            <View style={styles.action}>
                                <TouchableOpacity style={[styles.round, styles.answer]} onPress={handleAnswer} disabled={busy}>
                                    {busy ? <ActivityIndicator color="#fff" /> : <Phone size={28} color="#fff" />}
                                </TouchableOpacity>
                                <Text style={styles.roundLabel}>Answer</Text>
                            </View>
                        </>
                    ) : (
                        <View style={styles.action}>
                            <TouchableOpacity style={[styles.round, styles.decline]} onPress={handleHangup} disabled={busy}>
                                <PhoneOff size={28} color="#fff" />
                            </TouchableOpacity>
                            <Text style={styles.roundLabel}>Hang up</Text>
                        </View>
                    )}
                </View>
            ) : null}

            {notice ? (
                <View style={[styles.pickupToast, { bottom: insets.bottom + 24 }]}>
                    <Text style={styles.pickupToastText}>{notice}</Text>
                </View>
            ) : null}
        </View>
    );

    if (Platform.OS === 'ios') {
        return <FullWindowOverlay>{screen}</FullWindowOverlay>;
    }
    return screen;
}

const styles = StyleSheet.create({
    idleRoot: {
        backgroundColor: 'transparent',
    },
    callRoot: {
        backgroundColor: '#09091A',
    },
    header: {
        paddingHorizontal: 24,
        paddingBottom: 12,
        zIndex: 2,
    },
    videoWrap: {
        flex: 1,
        justifyContent: 'center',
        zIndex: 2,
    },
    videoStage: {
        alignSelf: 'stretch',
        aspectRatio: 16 / 9,
        overflow: 'hidden',
        backgroundColor: '#09091A',
    },
    kicker: {
        textAlign: 'center',
        color: 'rgba(255,255,255,0.45)',
        letterSpacing: 2,
        fontSize: 12,
        fontFamily: CF.semibold,
        textTransform: 'uppercase',
    },
    title: {
        textAlign: 'center',
        color: '#fff',
        fontSize: 28,
        lineHeight: 34,
        fontFamily: CF.bold,
        marginTop: 4,
    },
    sub: {
        textAlign: 'center',
        color: 'rgba(255,255,255,0.6)',
        fontSize: 16,
        marginTop: 8,
        fontFamily: CF.regular,
    },
    previewEmpty: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    actions: {
        marginTop: 16,
        flexDirection: 'row',
        justifyContent: 'space-evenly',
        alignItems: 'flex-start',
        paddingHorizontal: 24,
        zIndex: 2,
    },
    action: {
        width: 96,
        alignItems: 'center',
    },
    round: {
        width: 72,
        height: 72,
        borderRadius: 36,
        alignItems: 'center',
        justifyContent: 'center',
    },
    answer: { backgroundColor: '#22c55e' },
    decline: { backgroundColor: '#ef4444' },
    unlock: { backgroundColor: '#8947ca' },
    roundLabel: {
        color: '#fff',
        fontSize: 13,
        lineHeight: 16,
        marginTop: 8,
        textAlign: 'center',
        fontFamily: CF.semibold,
    },
    pickupToast: {
        position: 'absolute',
        left: 24,
        right: 24,
        zIndex: 90,
        backgroundColor: 'rgba(18,18,32,0.94)',
        borderWidth: 1,
        borderColor: 'rgba(255,255,255,0.12)',
        paddingHorizontal: 16,
        paddingVertical: 14,
        borderRadius: 16,
        alignItems: 'center',
    },
    pickupToastText: { color: '#fff', fontSize: 15, fontFamily: CF.semibold, textAlign: 'center' },
});

export default memo(IntercomCallModal);
