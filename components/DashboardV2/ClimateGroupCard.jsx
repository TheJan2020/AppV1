/**
 * ClimateGroupCard
 * ──────────────────────────────────────────────────────────────
 * Same grouped shell as Lights / Covers — tuned for 1–few AC units.
 *
 * Always visible: header (name + on/off), temperature, HVAC mode pills
 * Chevron (in ClimateCard): fan speed, presets, timer
 */

import React, { useState, useCallback, useMemo } from 'react';
import {
    View, Text, StyleSheet, TouchableOpacity,
    LayoutAnimation, Platform, UIManager,
} from 'react-native';
import { Wind } from 'lucide-react-native';
import * as Haptics from 'expo-haptics';
import ClimateCard from './ClimateCard';
import { Heading, RoomDeviceStatus } from '../../utils/typography';
import RoomGroupIconButton, { ROOM_GROUP_ICON_GLYPH_SIZE } from './RoomGroupIconButton';
import { applyClimatePower, isClimatePoweredOn } from '../../utils/acPowerSwitch';

if (Platform.OS === 'android' && UIManager.setLayoutAnimationEnabledExperimental) {
    UIManager.setLayoutAnimationEnabledExperimental(true);
}

export default function ClimateGroupCard({
    climates = [],
    onUpdate,
    checkNeedsChange,
    variant = 'default',
}) {
    const isTabletSplit = variant === 'tabletSplit';
    const [detailsExpanded, setDetailsExpanded] = useState(false);

    const anyOn = useMemo(() => climates.some(isClimatePoweredOn), [climates]);
    const primary = climates[0];
    const primaryOn = primary ? isClimatePoweredOn(primary) : false;

    const turnOnMode = (climate) => {
        const attrs = climate?.stateObj?.attributes || {};
        const modes = attrs.hvac_modes || [];
        const last = attrs.last_on_operation;
        if (last && modes.includes(last) && last !== 'off') return last;
        return modes.find((m) => m !== 'off') || 'cool';
    };

    const handleMasterToggle = useCallback(() => {
        if (!climates.length) return;
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        climates.forEach((c) => {
            if (anyOn) {
                applyClimatePower(c, false, onUpdate);
            } else {
                applyClimatePower(c, true, onUpdate, turnOnMode(c));
            }
        });
    }, [climates, anyOn, onUpdate]);

    const toggleOne = useCallback((climate) => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
        if (isClimatePoweredOn(climate)) {
            applyClimatePower(climate, false, onUpdate);
            return;
        }
        applyClimatePower(climate, true, onUpdate, turnOnMode(climate));
    }, [onUpdate]);

    const toggleDetails = () => {
        if (Platform.OS !== 'android') {
            LayoutAnimation.configureNext(LayoutAnimation.Presets.easeInEaseOut);
        }
        setDetailsExpanded((v) => !v);
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light);
    };

    if (!climates.length) return null;

    const headerName = climates.length === 1
        ? (primary.displayName || 'Climate')
        : 'Climate';
    const headerStatus = climates.length === 1
        ? (primaryOn ? 'ON' : 'OFF')
        : `${climates.filter(isClimatePoweredOn).length} ON`;

    return (
        <View style={[styles.container, isTabletSplit && styles.containerTabletSplit]}>
            <View style={isTabletSplit ? styles.tabletSplitInner : undefined}>
                <View style={[styles.header, isTabletSplit && styles.headerTabletSplit]}>
                    <RoomGroupIconButton
                        active={anyOn}
                        onPress={handleMasterToggle}
                        accessibilityLabel="Toggle climate"
                    >
                        <Wind size={ROOM_GROUP_ICON_GLYPH_SIZE} color="#fff" strokeWidth={2} />
                    </RoomGroupIconButton>
                    <View style={styles.headerTextBlock}>
                        <Text style={styles.headerTitle} numberOfLines={1}>
                            {headerName}
                        </Text>
                        <Text style={[
                            styles.headerStatus,
                            primaryOn && climates.length === 1 && styles.headerStatusOn,
                        ]}>
                            {headerStatus}
                        </Text>
                    </View>
                </View>

                {climates.map((climate, index) => (
                    <View
                        key={climate.entity_id}
                        style={[
                            styles.unitBlock,
                            index > 0 && styles.unitBlockSpaced,
                        ]}
                    >
                        {climates.length > 1 && (
                            <View style={styles.header}>
                                <RoomGroupIconButton
                                    active={isClimatePoweredOn(climate)}
                                    colors={['#3981B9', '#44C8CA']}
                                    activeColor="#44C8CA"
                                    onPress={() => toggleOne(climate)}
                                    accessibilityLabel={
                                        isClimatePoweredOn(climate)
                                            ? `Turn ${climate.displayName || 'air conditioner'} off`
                                            : `Turn ${climate.displayName || 'air conditioner'} on`
                                    }
                                >
                                    <Wind size={ROOM_GROUP_ICON_GLYPH_SIZE} color="#fff" strokeWidth={2} />
                                </RoomGroupIconButton>
                                <View style={styles.headerTextBlock}>
                                    <Text style={styles.headerTitle} numberOfLines={1}>
                                        {climate.displayName || 'Climate'}
                                    </Text>
                                    <Text style={[
                                        styles.headerStatus,
                                        isClimatePoweredOn(climate) && styles.headerStatusOn,
                                    ]}>
                                        {isClimatePoweredOn(climate) ? 'ON' : 'OFF'}
                                    </Text>
                                </View>
                            </View>
                        )}
                        <ClimateCard
                            climate={climate}
                            embedded
                            detailsExpanded={detailsExpanded}
                            onToggleDetails={toggleDetails}
                            needsChange={checkNeedsChange?.(climate.entity_id)}
                            onUpdate={onUpdate}
                        />
                    </View>
                ))}

            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        backgroundColor: '#13132A',
        borderRadius: 20,
        paddingHorizontal: 18,
        paddingTop: 18,
        paddingBottom: 28,
        marginBottom: 12,
        overflow: 'visible',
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
    },
    header: {
        flexDirection: 'row',
        alignItems: 'center',
        marginBottom: 16,
    },
    headerTabletSplit: {
        marginBottom: 12,
    },
    headerTextBlock: {
        flex: 1,
        justifyContent: 'center',
    },
    headerTitle: { ...Heading.md, color: '#fff' },
    headerStatus: {
        ...RoomDeviceStatus,
        marginTop: 2,
        fontSize: 13,
        color: 'rgba(255,255,255,0.45)',
    },
    headerStatusOn: {
        color: '#44C8CA',
    },
    unitBlock: {},
    unitBlockSpaced: {
        marginTop: 8,
        paddingTop: 16,
        borderTopWidth: 1,
        borderTopColor: 'rgba(255,255,255,0.06)',
    },
});
