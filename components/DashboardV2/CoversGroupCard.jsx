/**
 * CoversGroupCard
 * ──────────────────────────────────────────────────────────────
 * Collapsed  → header (icon [tappable → toggle master], title, "X Open" badge)
 *              + adaptive dots row
 *              + master-position slider  ← shown ONLY when a "Master Curtain" entity exists
 *              + chevron
 * Expanded   → 2-column grid of individual CoverCards (master excluded)
 *
 * Master curtain detection:
 *   entity_id  OR  displayName contains "master_curtain" or "master curtain" (case-insensitive)
 *
 * Slider:
 *   • Uses Animated.Value → native-thread updates, zero React re-renders during drag
 *   • On finger-up: onUpdate(masterEntity, 'cover', 'set_cover_position', { position })
 *   • HA handles propagation to all real curtains — the app never fans out
 *
 * Individual cards remain fully independent (toggle / position via their own CoverCard UI).
 *
 * Cover state:  'open' | 'opening' | 'closing' | 'closed'
 * Position:     always 0 = closed, 100 = open (UI + HA set_cover_position).
 * Master:       ignore HA state string — slider / open-closed from current_position only.
 */

import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
    View, Text, StyleSheet, TouchableOpacity,
    LayoutAnimation, Platform, UIManager, useWindowDimensions,
} from 'react-native';
import { LayoutGrid, ChevronDown, ChevronUp, ChevronLeft, ChevronRight, DoorClosed, DoorOpen } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import CoverCard, { AllLayersCoverCard } from './CoverCard';
import CoverLayerFilter from './CoverLayerFilter';
import { Heading, CF, RoomDeviceStatus } from '../../utils/typography';
import { groupCoversByWindow, layersForWindow, defaultLayerTab, ALL_LAYERS_ID, COVER_LAYER_Z_ORDER, isMasterCover, isCoverBackward, resolveCoverMotion, readCoverOpenPercent, uiOpenPercentToHaPosition, isCoverUiOpen, haCoverService } from '../../utils/coverWindows';
import { toggleCoverWindow, toggleCoverEntities } from '../../utils/coverWindowControl';
import SmoothSlider, { SMOOTH_SLIDER_THUMB as THUMB, SMOOTH_SLIDER_TRACK as TRACK } from './SmoothSlider';
import RoomGroupIconButton, { ROOM_GROUP_ICON_GLYPH_SIZE } from './RoomGroupIconButton';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
}

/** Matches LightsGroupCard — room content 20+20, group card 18+18 */
const COVERS_GROUP_HORIZONTAL_PAD = 18;
const COVERS_GRID_GAP = 10;
/** Gap between master-controller commands to each curtain. */
const MASTER_SEND_GAP_MS = 200;
/** A curtain this close to the target (in %) counts as arrived. */
const MASTER_POSITION_TOLERANCE = 1;
const MASTER_MAX_RETRIES = 3;
const TABLET_WINDOW_HEIGHT = 380;
const WINDOW_PAIR_GAP = 12;

// ── Helpers ───────────────────────────────────────────────────────────────
function getPosition(cover) {
    return readCoverOpenPercent(cover);
}

function isActive(cover) {
    return isCoverUiOpen(cover);
}

/** One dot per curtain layer (chiffon, blackout), not per duplicate HA entity. */
function coversForDots(covers) {
    const byKey = new Map();
    for (const cover of covers) {
        const layer = cover?.coverLayer || null;
        const key = layer
            ? `${cover.windowId || 'room'}|${layer}`
            : (cover?.entity_id || '');
        if (!key) continue;
        const prev = byKey.get(key);
        if (!prev || (isActive(cover) && !isActive(prev))) byKey.set(key, cover);
    }
    return [...byKey.values()].sort((a, b) => {
        const ai = COVER_LAYER_Z_ORDER.indexOf(a.coverLayer);
        const bi = COVER_LAYER_Z_ORDER.indexOf(b.coverLayer);
        return (ai === -1 ? 99 : ai) - (bi === -1 ? 99 : bi);
    });
}

/** Returns true for any curtain cover type (treated as window when ungrouped) */
function isCurtainType(cover) {
    const t = cover.coverType || '';
    return t === 'curtain_middle' || t === 'curtain_left' || t === 'curtain_right' || t === 'curtain_roll';
}

/** Curtains only — shutters and garage doors are never moved by the master slider. */
function isMasterTargetCurtain(cover) {
    const t = cover?.coverType || '';
    if (t === 'shutter' || t === 'garage') return false;
    if (cover?.coverLayer === 'shutter') return false;
    const hay = `${cover?.entity_id || ''} ${cover?.displayName || ''}`.toLowerCase();
    return !hay.includes('garage');
}

const SENSOR_SIDE_ORDER = { left: 0, middle: 1, center: 1, right: 2 };

function windowSensorFriendlyName(entity, entityId) {
    return (
        entity?.attributes?.friendly_name
        || entity?.stateObj?.attributes?.friendly_name
        || entity?.displayName
        || entity?.name
        || String(entityId || '').replace(/^binary_sensor\./, '').replace(/_/g, ' ')
    );
}

/** "Window C Right Sensor" → "Right" so each chip is Left / Right next to the window name. */
function windowSensorSideLabel(rawLabel, windowName) {
    const hay = String(rawLabel || '').toLowerCase();
    if (/\bright\b/.test(hay)) return 'Right';
    if (/\bleft\b/.test(hay)) return 'Left';
    if (/\bmiddle\b|\bcenter\b/.test(hay)) return 'Middle';

    let rest = String(rawLabel || '').trim();
    const win = String(windowName || '').trim();
    if (win && rest.toLowerCase().startsWith(win.toLowerCase())) {
        rest = rest.slice(win.length).replace(/^[\s\-–_:]+/, '');
    }
    rest = rest.replace(/\bsensors?\b/gi, '').replace(/\s+/g, ' ').trim();
    return rest || rawLabel || 'Sensor';
}

function windowSensorSideKey(label) {
    const hay = String(label || '').toLowerCase();
    if (/\bleft\b/.test(hay)) return 'left';
    if (/\bright\b/.test(hay)) return 'right';
    if (/\bmiddle\b|\bcenter\b/.test(hay)) return 'middle';
    return 'other';
}

// ── Adaptive dots row ─────────────────────────────────────────────────────
function DotsRow({ covers }) {
    const n       = covers.length;
    const dotSize = n > 20 ? 7 : n > 14 ? 9 : 13;
    const gap     = n > 20 ? 3  : n > 14 ? 4  : 7;

    return (
        <View style={styles.dotsRow}>
            {covers.map((c) => {
                const active = isActive(c);
                return (
                    <View
                        key={c.entity_id}
                        style={{
                            width:            dotSize,
                            height:           dotSize,
                            borderRadius:     dotSize / 2,
                            marginHorizontal: gap / 2,
                            marginVertical:   2,
                            backgroundColor:  active ? '#44C8CA' : 'rgba(68,200,202,0.23)',
                        }}
                    />
                );
            })}
        </View>
    );
}

function PositionSlider({ value, onRelease, onDragStart, onDragEnd }) {
    return (
        <View pointerEvents="box-none">
            <SmoothSlider
                value={value}
                max={100}
                minVal={0}
                onRelease={onRelease}
                onDragStart={onDragStart}
                onDragEnd={onDragEnd}
                showFill
                showBubble
                fillColor="rgba(58,123,213,0.55)"
                trackBg={<View style={styles.sliderRail} />}
            />
            <View style={styles.sliderHints} pointerEvents="none">
                <View style={styles.sliderHintItem}>
                    <ChevronLeft size={14} color="rgba(255,255,255,0.35)" strokeWidth={2.5} />
                    <Text style={styles.sliderHintClose}>Close</Text>
                </View>
                <View style={styles.sliderHintItem}>
                    <Text style={styles.sliderHintOpen}>Open</Text>
                    <ChevronRight size={14} color="rgba(68,200,202,0.65)" strokeWidth={2.5} />
                </View>
            </View>
        </View>
    );
}

// ── Individual expanded cover card — uses the full CoverCard design ───────
function ExpandedCoverCard({ cover, allEntities, weather, onUpdate, onSliderDragStart, onSliderDragEnd, cardHeight }) {
    const sensorId = cover.linkedSensorId || cover.entity_id.replace('cover.', 'sensor.');
    const sensor   = allEntities?.find(e => e.entity_id === sensorId);
    return (
        <CoverCard
            cover={cover}
            sensor={sensor}
            weather={weather}
            cardHeight={cardHeight}
            onUpdate={onUpdate}
            onSliderDragStart={onSliderDragStart}
            onSliderDragEnd={onSliderDragEnd}
        />
    );
}

/** iPhone keeps every layer mounted so switching tabs is instant.
 *  Android only builds the layer on screen — hidden cards were still
 *  drawing every pleat and made the windows section slow to appear. */
function WindowTabPanel({ active, children }) {
    if (Platform.OS === 'android' && !active) return null;
    return (
        <View
            style={[styles.windowTabPanel, !active && styles.windowTabPanelHidden]}
            pointerEvents={active ? 'auto' : 'none'}
            collapsable={false}
        >
            {children}
        </View>
    );
}

// ── Window group — filter by layer, show matching cover cards ─────────────
function WindowCoverSection({
    window, covers, allEntities, weather, onUpdate, onSliderDragStart, onSliderDragEnd, gridColumns, coverCellWidth,
    onToggleOverride, paired, pairWidth, cardHeight,
}) {
    const layers = useMemo(() => layersForWindow(covers), [covers]);
    const [activeLayer, setActiveLayer] = useState(() => defaultLayerTab(layersForWindow(covers)));
    const [toggling, setToggling] = useState(false);

    useEffect(() => {
        if (layers.length && !layers.some(l => l.id === activeLayer)) {
            setActiveLayer(defaultLayerTab(layers));
        }
    }, [layers, activeLayer]);

    const showAllTab = layers.some(l => l.id === ALL_LAYERS_ID);
    const windowIsOpen = covers.some(isActive);
    const windowContactSensors = useMemo(() => {
        const ids = Array.isArray(window?.sensor_ids) ? window.sensor_ids : [];
        if (!ids.length) return [];
        return ids.map((id) => {
            const entity = allEntities?.find((e) => e.entity_id === id);
            const state = String(entity?.state || entity?.stateObj?.state || '').toLowerCase();
            const open = state === 'on' || state === 'open' || state === 'true' || state === '1';
            const rawLabel = windowSensorFriendlyName(entity, id);
            const side = windowSensorSideLabel(rawLabel, window?.name);
            return { id, side, open, sortKey: windowSensorSideKey(side) };
        }).sort((a, b) => (SENSOR_SIDE_ORDER[a.sortKey] ?? 9) - (SENSOR_SIDE_ORDER[b.sortKey] ?? 9));
    }, [window?.sensor_ids, window?.name, allEntities]);

    const handleWindowToggle = async () => {
        if (toggling) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

        // Synthetic (ungrouped) curtain — toggle entity directly, no window API call
        if (onToggleOverride) {
            onToggleOverride(windowIsOpen);
            return;
        }

        setToggling(true);
        try {
            await toggleCoverWindow(window.id);
        } catch (err) {
            console.warn('[WindowCoverSection] toggle failed:', err?.message ?? err);
            const service = windowIsOpen ? 'close_cover' : 'open_cover';
            covers.forEach(c => onUpdate?.(c.entity_id, 'cover', haCoverService(c, service), {}));
        } finally {
            setToggling(false);
        }
    };

    return (
        <View style={[
            styles.windowSection,
            paired && pairWidth > 0 && { width: pairWidth, borderBottomWidth: 0 },
        ]}>
            <View style={styles.windowHeader}>
                <RoomGroupIconButton
                    active={windowIsOpen}
                    onPress={handleWindowToggle}
                    disabled={toggling}
                    accessibilityLabel={`Toggle ${window.name}`}
                >
                    <LayoutGrid size={ROOM_GROUP_ICON_GLYPH_SIZE} color="#fff" strokeWidth={1.2} />
                </RoomGroupIconButton>
                <Text style={styles.windowTitle}>{window.name}</Text>
                {windowContactSensors.length > 0 ? (
                    <View style={styles.windowSensorRow}>
                        {windowContactSensors.map((s) => {
                            const Icon = s.open ? DoorOpen : DoorClosed;
                            const iconColor = s.open ? '#EF5350' : '#4CAF50';
                            return (
                                <View
                                    key={s.id}
                                    style={[styles.windowSensorChip, s.open && styles.windowSensorChipOpen]}
                                    accessibilityLabel={`${s.side} ${s.open ? 'open' : 'closed'}`}
                                >
                                    <Icon size={14} color={iconColor} strokeWidth={2.2} />
                                    <Text style={styles.windowSensorSide}>{s.side}</Text>
                                </View>
                            );
                        })}
                    </View>
                ) : null}
            </View>
            {covers.length === 0 ? (
                <Text style={styles.windowEmpty}>No curtains assigned yet. Add them on Cover Mapping → Windows.</Text>
            ) : (
                <>
            <CoverLayerFilter
                options={layers}
                value={activeLayer}
                onChange={setActiveLayer}
            />
            <View style={[
                styles.grid,
                styles.windowGrid,
                styles.windowTabStack,
                cardHeight ? { minHeight: cardHeight } : null,
            ]}>
                {showAllTab && (
                    <WindowTabPanel active={activeLayer === ALL_LAYERS_ID}>
                        <View style={[styles.cell, styles.cellWindow, styles.cellFullWidth]}>
                            <AllLayersCoverCard
                                covers={covers}
                                windowName={window.name}
                                weather={weather}
                                cardHeight={cardHeight}
                                onUpdate={onUpdate}
                                onSliderDragStart={onSliderDragStart}
                                onSliderDragEnd={onSliderDragEnd}
                            />
                        </View>
                    </WindowTabPanel>
                )}
                {covers.map(c => (
                    <WindowTabPanel key={c.entity_id} active={activeLayer === c.coverLayer}>
                        <View style={[styles.cell, styles.cellWindow, styles.cellFullWidth]}>
                            <ExpandedCoverCard
                                cover={c}
                                allEntities={allEntities}
                                weather={weather}
                                cardHeight={cardHeight}
                                onUpdate={onUpdate}
                                onSliderDragStart={onSliderDragStart}
                                onSliderDragEnd={onSliderDragEnd}
                            />
                        </View>
                    </WindowTabPanel>
                ))}
            </View>
                </>
            )}
        </View>
    );
}

// ── Main component ────────────────────────────────────────────────────────
export default function CoversGroupCard({
    covers = [], allEntities = [], onUpdate, onSliderDragStart, onSliderDragEnd,
    gridColumns = 2, variant = 'default', coverWindows = [], room = null, contentWidth,
    roomEntityIds = [],
}) {
    const isTabletSplit = variant === 'tabletSplit';
    const [expanded, setExpanded] = useState(false);
    const { width: windowWidth, height: windowHeight } = useWindowDimensions();
    const shortSide = Math.min(windowWidth, windowHeight);
    const tabletWindows = shortSide >= 768 || (Platform.OS === 'android' && windowWidth > windowHeight);

    const coverCellWidth = useMemo(() => {
        const cols = Math.max(1, gridColumns);
        const ww = windowWidth > 0 ? windowWidth : 375;
        const inner =
            contentWidth != null && contentWidth > 0
                ? contentWidth - COVERS_GROUP_HORIZONTAL_PAD * 2
                : ww - 40 - COVERS_GROUP_HORIZONTAL_PAD * 2;
        return Math.max(0, Math.floor((inner - COVERS_GRID_GAP * (cols - 1)) / cols));
    }, [windowWidth, contentWidth, gridColumns]);

    const windowPairWidth = useMemo(() => {
        if (!tabletWindows) return 0;
        const ww = windowWidth > 0 ? windowWidth : 1024;
        const inner =
            contentWidth != null && contentWidth > 0
                ? (isTabletSplit ? contentWidth : contentWidth - COVERS_GROUP_HORIZONTAL_PAD * 2)
                : ww - 40 - COVERS_GROUP_HORIZONTAL_PAD * 2;
        return Math.max(0, Math.floor((inner - WINDOW_PAIR_GAP) / 2));
    }, [tabletWindows, windowWidth, contentWidth, isTabletSplit]);

    const weatherEntity = useMemo(
        () => allEntities?.find((e) => e.entity_id?.startsWith('weather.')),
        [allEntities],
    );

    // ── Master curtain detection ──────────────────────────────────────────
    const masterCover      = covers.find(isMasterCover);
    const individualCovers = covers.filter(c => !isMasterCover(c));
    const masterPos        = masterCover ? getPosition(masterCover) : 0;

    const [groupToggling, setGroupToggling] = useState(false);

    const { windowGroups, ungrouped } = useMemo(
        () => groupCoversByWindow(individualCovers, coverWindows, room, { roomEntityIds }),
        [individualCovers, coverWindows, room, roomEntityIds],
    );
    const hasWindowGroups = windowGroups.length > 0;
    const dotCovers = useMemo(() => {
        const pool = hasWindowGroups
            ? windowGroups.flatMap((group) => group.covers.map((cover) => ({
                ...cover,
                windowId: cover.windowId || group.window?.id,
            })))
            : individualCovers;
        return coversForDots(pool);
    }, [hasWindowGroups, windowGroups, individualCovers]);
    const openCount = dotCovers.filter(isActive).length;
    // Dots follow chiffon / blackout. A leftover master position must not
    // show the room as open when those curtains are closed.
    const groupIsOpen = openCount > 0;
    const sliderValue = groupIsOpen
        ? Math.round(Math.max(
            ...dotCovers.filter(isActive).map(getPosition),
            masterCover && isCoverUiOpen(masterCover) ? masterPos : 0,
        ))
        : 0;

    // ── App master (multi-window rooms) ───────────────────────────────────
    // HA's master curtain does not know which curtains are wired backward, so
    // with 2+ windows the app sends a direction-corrected command to each one.
    const appMasterTargets = useMemo(() => {
        const pool = hasWindowGroups
            ? windowGroups.flatMap((g) => g.covers)
            : individualCovers.filter(isCurtainType);
        const seen = new Set();
        return pool.filter((c) => {
            if (!c?.entity_id || seen.has(c.entity_id) || !isMasterTargetCurtain(c)) return false;
            seen.add(c.entity_id);
            return true;
        });
    }, [hasWindowGroups, windowGroups, individualCovers]);
    const masterWindowCount = hasWindowGroups
        ? windowGroups.filter((g) => g.covers.some((c) => appMasterTargets.includes(c))).length
        : appMasterTargets.length;
    const useAppMaster = masterWindowCount > 1 && appMasterTargets.length > 1;
    const appMasterOpen = appMasterTargets.some(isActive);
    // Slider = average open % over every physical curtain (chiffon / blackout
    // per window). 1 of 4 curtains at 50% → 13%, not 50%.
    const appMasterValue = useMemo(() => {
        const byKey = new Map();
        const add = (cover, windowId) => {
            if (!appMasterTargets.includes(cover)) return;
            const key = cover.coverLayer
                ? `${windowId || cover.windowId || 'room'}|${cover.coverLayer}`
                : cover.entity_id;
            if (!byKey.has(key)) byKey.set(key, cover);
        };
        if (hasWindowGroups) {
            windowGroups.forEach((g) => g.covers.forEach((c) => add(c, g.window?.id)));
        } else {
            appMasterTargets.forEach((c) => add(c, null));
        }
        const list = [...byKey.values()];
        if (!list.length) return 0;
        const total = list.reduce((sum, c) => sum + (getPosition(c) || 0), 0);
        return Math.max(0, Math.min(100, Math.round(total / list.length)));
    }, [appMasterTargets, hasWindowGroups, windowGroups]);

    const appMasterTargetsRef = useRef(appMasterTargets);
    appMasterTargetsRef.current = appMasterTargets;

    // While curtains travel, HA reports every position on the way (90, 70, 40 …).
    // Following those makes the slider jump back toward "open" before it closes.
    // So after the user sets a value, the slider holds that target until the
    // curtains arrive or stop moving, then shows the real average again.
    const [masterHold, setMasterHold] = useState(null);
    const lastValueChangeRef = useRef(Date.now());
    useEffect(() => {
        lastValueChangeRef.current = Date.now();
        setMasterHold((hold) => (hold != null && Math.abs(appMasterValue - hold) <= 2 ? null : hold));
    }, [appMasterValue]);
    const shownMasterValue = masterHold != null ? masterHold : appMasterValue;

    // When the hold ends, rebuild the slider so it shows the truth even if the
    // curtains never reported the new position.
    const [sliderEpoch, setSliderEpoch] = useState(0);
    const sliderResetRef = useRef(null);
    const sliderDraggingRef = useRef(false);
    const scheduleSliderReset = useCallback((attempt = 0) => {
        if (sliderResetRef.current) clearTimeout(sliderResetRef.current);
        sliderResetRef.current = setTimeout(() => {
            sliderResetRef.current = null;
            // Never rebuild the slider while a finger is on it.
            if (sliderDraggingRef.current) {
                scheduleSliderReset(attempt);
                return;
            }
            const moving = (appMasterTargetsRef.current || []).some((c) => {
                const m = resolveCoverMotion(c);
                return m.opening || m.closing;
            });
            const recentlyChanged = Date.now() - lastValueChangeRef.current < 3000;
            if ((moving || recentlyChanged) && attempt < 20) {
                scheduleSliderReset(attempt + 1);
                return;
            }
            setMasterHold(null);
            setSliderEpoch((n) => n + 1);
        }, 4000);
    }, []);
    useEffect(() => () => {
        if (sliderResetRef.current) clearTimeout(sliderResetRef.current);
    }, []);

    /** uiPercent: 0 = closed … 100 = open, applied per curtain with its own direction. */
    const masterRetryRef = useRef(null);
    useEffect(() => () => {
        if (masterRetryRef.current) clearTimeout(masterRetryRef.current);
    }, []);

    /** Send one curtain to ui% the same way its own window card does. */
    const sendCoverTo = useCallback((c, ui) => {
        const sf = c?.stateObj?.attributes?.supported_features;
        // HA SET_POSITION = 4. Unknown features → assume position works (like the window cards).
        const canSetPosition = sf == null || (Number(sf) & 4) !== 0;
        if (!canSetPosition && ui >= 100) {
            onUpdate?.(c.entity_id, 'cover', haCoverService(c, 'open_cover'), {});
        } else if (!canSetPosition && ui <= 0) {
            onUpdate?.(c.entity_id, 'cover', haCoverService(c, 'close_cover'), {});
        } else {
            onUpdate?.(c.entity_id, 'cover', 'set_cover_position', {
                position: uiOpenPercentToHaPosition(c, ui),
            });
        }
    }, [onUpdate]);

    const applyAppMaster = useCallback((uiPercent) => {
        const ui = Math.max(0, Math.min(100, Math.round(Number(uiPercent) || 0)));
        setMasterHold(ui);
        scheduleSliderReset();
        console.log('[CoversMaster] apply', ui, appMasterTargets.map((c) => `${c.entity_id}${isCoverBackward(c) ? ' (backward)' : ''}`));
        // Send one curtain at a time with a short gap. Firing every command in the
        // same millisecond can make Home Assistant scripts / template covers that
        // run one at a time drop some of them.
        appMasterTargets.forEach((c, i) => {
            if (i === 0) sendCoverTo(c, ui);
            else setTimeout(() => sendCoverTo(c, ui), i * MASTER_SEND_GAP_MS);
        });

        // Curtains often stop a little short (97 instead of 100) or drop a command.
        // After they settle, send the target again to any curtain that is off,
        // up to MASTER_MAX_RETRIES times.
        if (masterRetryRef.current) clearTimeout(masterRetryRef.current);
        const verify = (attempt) => {
            masterRetryRef.current = setTimeout(() => {
                masterRetryRef.current = null;
                const missed = [];
                (appMasterTargetsRef.current || []).forEach((c) => {
                    const motion = resolveCoverMotion(c);
                    if (motion.opening || motion.closing) {
                        missed.push(c); // still travelling — check again later
                        return;
                    }
                    const pos = getPosition(c);
                    if (Math.abs(pos - ui) <= MASTER_POSITION_TOLERANCE) return;
                    const attrs = c?.stateObj?.attributes || {};
                    console.log('[CoversMaster] retry', attempt + 1, c.entity_id, {
                        haState: c?.stateObj?.state,
                        haPosition: attrs.current_position,
                        uiPosition: pos,
                        want: ui,
                    });
                    missed.push(c);
                    setTimeout(() => sendCoverTo(c, ui), missed.length * MASTER_SEND_GAP_MS);
                });
                if (missed.length && attempt + 1 < MASTER_MAX_RETRIES) verify(attempt + 1);
            }, 6000);
        };
        verify(0);
    }, [appMasterTargets, sendCoverTo, scheduleSliderReset]);

    // ── Header icon → master curtain, or toggle all room covers via API ───
    const handleMasterToggle = async () => {
        if (groupToggling) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);

        if (useAppMaster) {
            applyAppMaster(appMasterOpen ? 0 : 100);
            return;
        }

        if (masterCover) {
            // Position-only: don't trust HA open/closed state or open_cover/close_cover.
            const currentlyOpen = isCoverUiOpen(masterCover);
            const targetUi = currentlyOpen ? 0 : 100;
            const haPosition = uiOpenPercentToHaPosition(masterCover, targetUi);
            onUpdate?.(masterCover.entity_id, 'cover', 'set_cover_position', { position: haPosition });
            return;
        }

        if (!individualCovers.length) return;

        setGroupToggling(true);
        try {
            await toggleCoverEntities(individualCovers.map(c => c.entity_id));
        } catch (err) {
            console.warn('[CoversGroupCard] room toggle failed:', err?.message ?? err);
            const service = groupIsOpen ? 'close_cover' : 'open_cover';
            individualCovers.forEach(c => onUpdate?.(c.entity_id, 'cover', haCoverService(c, service), {}));
        } finally {
            setGroupToggling(false);
        }
    };

    // ── Slider release → one call to master, HA propagates to all curtains ─
    const handleSliderDragStart = useCallback(() => {
        sliderDraggingRef.current = true;
        onSliderDragStart?.();
    }, [onSliderDragStart]);
    const handleSliderDragEnd = useCallback(() => {
        sliderDraggingRef.current = false;
        onSliderDragEnd?.();
    }, [onSliderDragEnd]);
    const handlePositionRelease = useCallback((rounded) => {
        scheduleSliderReset();
        if (useAppMaster) {
            applyAppMaster(rounded);
            return;
        }
        if (!masterCover) return;
        const haPosition = uiOpenPercentToHaPosition(masterCover, rounded);
        onUpdate?.(masterCover.entity_id, 'cover', 'set_cover_position', { position: haPosition });
    }, [useAppMaster, applyAppMaster, masterCover, onUpdate, scheduleSliderReset]);

    const toggle = () => {
        if (Platform.OS !== 'android') {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        }
        setExpanded(v => !v);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    };

    const collapsedSummary = (
        <>
            <View style={[styles.header, isTabletSplit && styles.headerTabletSplit]}>
                <RoomGroupIconButton
                    active={useAppMaster ? appMasterOpen : groupIsOpen}
                    onPress={handleMasterToggle}
                    disabled={groupToggling || !(useAppMaster || masterCover || individualCovers.length)}
                    accessibilityLabel="Toggle all windows"
                >
                    <LayoutGrid size={ROOM_GROUP_ICON_GLYPH_SIZE} color="#fff" strokeWidth={1.2} />
                </RoomGroupIconButton>
                <View style={styles.headerTextBlock}>
                    <Text style={styles.headerTitle}>Windows</Text>
                    <Text style={[styles.headerStatus, openCount > 0 && styles.headerStatusOn]}>
                        {openCount > 0 ? `${openCount} OPEN` : 'CLOSED'}
                    </Text>
                </View>
            </View>

            <DotsRow covers={dotCovers} />

            {(useAppMaster || masterCover) && (
                <View style={styles.sliderSection}>
                    <PositionSlider
                        key={sliderEpoch}
                        value={useAppMaster ? shownMasterValue : sliderValue}
                        onRelease={handlePositionRelease}
                        onDragStart={handleSliderDragStart}
                        onDragEnd={handleSliderDragEnd}
                    />
                </View>
            )}
        </>
    );

    return (
        <View style={[styles.container, isTabletSplit && styles.containerTabletSplit]}>
            <View style={isTabletSplit ? styles.tabletSplitInner : undefined}>
            {isTabletSplit ? (
                <View style={styles.tabletSplitTop}>{collapsedSummary}</View>
            ) : (
                collapsedSummary
            )}

            {/* Chevron — above expanded content so it pins to panel bottom when collapsed (same as Lights) */}
            <TouchableOpacity style={styles.chevron} onPress={toggle} activeOpacity={0.7}>
                {expanded
                    ? <ChevronUp   size={22} color="rgba(255,255,255,0.45)" />
                    : <ChevronDown size={22} color="rgba(255,255,255,0.45)" />}
            </TouchableOpacity>

            {/* Expanded grid — master curtain excluded */}
            {expanded && (
                <>
                    {(() => {
                        const windowCards = [];
                        const pairProps = tabletWindows
                            ? { paired: true, pairWidth: windowPairWidth, cardHeight: TABLET_WINDOW_HEIGHT }
                            : {};
                        if (hasWindowGroups) {
                            windowGroups.forEach(({ window, covers: winCovers }) => {
                                windowCards.push(
                                    <WindowCoverSection
                                        key={window.id}
                                        window={window}
                                        covers={winCovers}
                                        allEntities={allEntities}
                                        weather={weatherEntity}
                                        onUpdate={onUpdate}
                                        onSliderDragStart={onSliderDragStart}
                                        onSliderDragEnd={onSliderDragEnd}
                                        gridColumns={gridColumns}
                                        coverCellWidth={coverCellWidth}
                                        {...pairProps}
                                    />
                                );
                            });
                        }
                        const coversToShow = hasWindowGroups ? ungrouped : individualCovers;
                        const ungroupedCurtains = hasWindowGroups
                            ? []
                            : coversToShow.filter(isCurtainType);
                        const ungroupedOther = coversToShow.filter(c => !isCurtainType(c) && c.coverType);
                        ungroupedCurtains.forEach(c => {
                            windowCards.push(
                                <WindowCoverSection
                                    key={c.entity_id}
                                    window={{ id: null, name: c.displayName }}
                                    covers={[c]}
                                    allEntities={allEntities}
                                    weather={weatherEntity}
                                    onUpdate={onUpdate}
                                    onSliderDragStart={onSliderDragStart}
                                    onSliderDragEnd={onSliderDragEnd}
                                    gridColumns={gridColumns}
                                    coverCellWidth={coverCellWidth}
                                    onToggleOverride={(isOpen) => {
                                        onUpdate?.(c.entity_id, 'cover', haCoverService(c, isOpen ? 'close_cover' : 'open_cover'), {});
                                    }}
                                    {...pairProps}
                                />
                            );
                        });
                        return (
                            <>
                                <View style={tabletWindows ? styles.windowPairRow : null}>
                                    {windowCards}
                                </View>

                                {/* Shutters, garage, and any non-curtain covers → plain grid */}
                                {ungroupedOther.length > 0 && (
                                    <View style={[styles.grid, isTabletSplit && styles.gridTabletSplit]}>
                                        {ungroupedOther.map(c => (
                                            <View
                                                key={c.entity_id}
                                                style={[
                                                    styles.cell,
                                                    gridColumns === 1
                                                        ? styles.cellFullWidth
                                                        : (coverCellWidth > 0 && { width: coverCellWidth }),
                                                ]}
                                            >
                                                <ExpandedCoverCard
                                                    cover={c}
                                                    allEntities={allEntities}
                                                    weather={weatherEntity}
                                                    onUpdate={onUpdate}
                                                    onSliderDragStart={onSliderDragStart}
                                                    onSliderDragEnd={onSliderDragEnd}
                                                />
                                            </View>
                                        ))}
                                    </View>
                                )}
                            </>
                        );
                    })()}
                </>
            )}
            </View>
        </View>
    );
}

// ── Styles ────────────────────────────────────────────────────────────────
const styles = StyleSheet.create({
    container: {
        backgroundColor: '#13132A',
        borderRadius: 20,
        paddingHorizontal: COVERS_GROUP_HORIZONTAL_PAD,
        paddingTop: 18,
        paddingBottom: 8,
        marginBottom: 12,
    },
    containerTabletSplit: {
        backgroundColor: 'transparent',
        borderRadius: 0,
        paddingHorizontal: 0,
        paddingTop: 0,
        paddingBottom: 0,
        marginBottom: 0,
        flex: 1,
    },
    tabletSplitInner: {
        flex: 1,
        justifyContent: 'space-between',
    },
    tabletSplitTop: {
        width: '100%',
    },

    // Header
    header:     { flexDirection: 'row', alignItems: 'center', marginBottom: 18 },
    headerTabletSplit: {
        marginBottom: 12,
    },
    headerTitle: { ...Heading.md, color: '#fff' },
    headerTextBlock: {
        flex: 1,
        justifyContent: 'center',
    },
    headerStatus: {
        ...RoomDeviceStatus,
        marginTop: 2,
        fontSize: 13,
        color: 'rgba(255,255,255,0.45)',
    },
    headerStatusOn: {
        color: '#44C8CA',
    },

    // Dots
    dotsRow: {
        flexDirection: 'row', flexWrap: 'wrap',
        justifyContent: 'center', alignItems: 'center',
        marginBottom: 16,
    },

    sliderSection: {
        marginBottom: 8,
    },

    sliderRail: {
        position: 'absolute', left: 0, right: 0,
        height: TRACK, borderRadius: TRACK / 2,
        backgroundColor: 'rgba(255,255,255,0.12)',
        top: (THUMB + 18 - TRACK) / 2,
    },

    sliderHints: {
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
        marginTop: 8,
        paddingHorizontal: 0,
    },
    sliderHintItem: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
    },
    sliderHintClose: {
        ...RoomDeviceStatus,
        color: 'rgba(255,255,255,0.35)',
        fontSize: 12,
    },
    sliderHintOpen: {
        ...RoomDeviceStatus,
        color: 'rgba(68,200,202,0.65)',
        fontSize: 12,
    },

    chevron: { alignItems: 'center', paddingVertical: 6 },

    // Expanded grid — same horizontal edge as slider (no negative margin / cell inset)
    grid: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        gap: 10,
        marginTop: 10,
        marginBottom: 8,
    },
    gridTabletSplit: {
        flex: 1,
        alignContent: 'flex-start',
    },
    cell: {
        marginBottom: 10,
    },
    cellFullWidth: {
        width: '100%',
    },
    cellWindow: {},
    windowPairRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        justifyContent: 'space-between',
        rowGap: 8,
    },
    windowSection: {
        marginTop: 8,
        marginBottom: 12,
        paddingBottom: 8,
        borderBottomWidth: 1,
        borderBottomColor: 'rgba(255,255,255,0.06)',
    },
    windowHeader: {
        flexDirection: 'row',
        alignItems: 'center',
        flexWrap: 'wrap',
        marginBottom: 10,
        gap: 10,
    },
    windowTitle: {
        color: 'rgba(255,255,255,0.85)',
        fontSize: 15,
        fontFamily: CF.semibold,
        flexGrow: 1,
        flexShrink: 1,
        minWidth: 72,
    },
    windowSensorRow: {
        flexDirection: 'row',
        flexWrap: 'wrap',
        alignItems: 'center',
        gap: 6,
        marginLeft: 'auto',
    },
    windowSensorChip: {
        flexDirection: 'row',
        alignItems: 'center',
        gap: 5,
        backgroundColor: 'rgba(255,255,255,0.08)',
        borderRadius: 999,
        paddingHorizontal: 9,
        paddingVertical: 4,
    },
    windowSensorChipOpen: {
        backgroundColor: 'rgba(239,83,80,0.12)',
    },
    windowSensorSide: {
        color: 'rgba(255,255,255,0.9)',
        fontSize: 12,
        fontFamily: CF.semibold,
    },
    windowGrid: {
        marginTop: 12,
        marginHorizontal: 0,
    },
    windowTabStack: {
        position: 'relative',
        width: '100%',
        minHeight: 300,
    },
    windowTabPanel: {
        width: '100%',
        zIndex: 2,
    },
    windowTabPanelHidden: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        opacity: 0,
        zIndex: 0,
    },
    windowEmpty: {
        color: 'rgba(255,255,255,0.35)',
        fontSize: 12,
        fontFamily: CF.regular,
        paddingVertical: 16,
        textAlign: 'center',
        width: '100%',
    },
});
