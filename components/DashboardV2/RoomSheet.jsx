import { View, StyleSheet } from 'react-native';
import BottomSheetModal from '../BottomSheetModal';
import RoomDetailView from './RoomDetailView';
import { useRoomAreaEntities } from '../../hooks/useRoomAreaEntities';

export default function RoomSheet({
    visible,
    onClose,
    room,
    registryAreas = [],
    registryDevices = [],
    registryEntities = [],
    allEntities = [],
    onToggle,
    lightMappings = [],
    mediaMappings = [],
    adminUrl,
    haUrl,
    haToken,
    showPreferenceButton = true,
    sensorMappings = [],
    coverMappings = [],
    coverWindows = [],
    climateMappings = [],
    musicAssistantEntryIds = [],
    browseMedia,
    callServiceWithResponse,
    systemHealthBanner = null,
    canControlHa = true,
    badgeConfig = null,
    appRole = null,
    onCameraPress,
    visibilityRows = [],
}) {
    if (!room) return null;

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
        windows,
        switches,
        automations,
        scripts,
        booleans,
    } = useRoomAreaEntities({
        room,
        registryAreas,
        registryDevices,
        registryEntities,
        allEntities,
        sensorMappings,
        coverMappings,
        mediaMappings,
        climateMappings,
        musicAssistantEntryIds,
        visibilityRows,
        badgeConfig,
        appRole,
    });

    return (
        <BottomSheetModal visible={visible} onClose={onClose} height="85%">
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
                        windows={windows}
                        switches={switches}
                        automations={automations}
                        scripts={scripts}
                        booleans={booleans}
                        allEntities={allEntities}
                        onToggle={onToggle}
                        onClose={onClose}
                        isModal={true}
                        lightMappings={lightMappings}
                        mediaMappings={mediaMappings}
                        adminUrl={adminUrl}
                        haUrl={haUrl}
                        haToken={haToken}
                        showPreferenceButton={showPreferenceButton}
                        sensorMappings={sensorMappings}
                        coverMappings={coverMappings}
                        coverWindows={coverWindows}
                        musicAssistantEntryIds={musicAssistantEntryIds}
                        browseMedia={browseMedia}
                        callServiceWithResponse={callServiceWithResponse}
                        systemHealthBanner={systemHealthBanner}
                        canControlHa={canControlHa}
                        appRole={appRole}
                        onCameraPress={onCameraPress}
                        badgeConfig={badgeConfig}
                    />
        </BottomSheetModal>
    );
}

const styles = StyleSheet.create({});
