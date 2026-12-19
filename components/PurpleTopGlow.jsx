import { Image } from 'expo-image';
import { StyleSheet, useWindowDimensions, View } from 'react-native';

/**
 * Purple header glow used on Home. Rendered with expo-image so Android
 * does not steal taps the way a stacked React Native Image overlay did.
 * Hidden on tablets: the arc sits in the middle of a wide screen.
 */
export default function PurpleTopGlow() {
    const { width, height } = useWindowDimensions();
    // Phones are locked to portrait. Landscape is the tablet, including
    // shorter Android tablets whose short side is under 768.
    const isTablet = width > height || Math.min(width, height) >= 600;
    if (isTablet) return null;

    return (
        <View
            pointerEvents="none"
            collapsable={false}
            accessible={false}
            importantForAccessibility="no-hide-descendants"
            style={styles.wrap}
        >
            <Image
                source={require('../assets/shadow.png')}
                style={styles.image}
                contentFit="contain"
                pointerEvents="none"
                accessible={false}
            />
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        height: 462.37,
        alignItems: 'center',
        zIndex: 1,
        elevation: 0,
    },
    image: {
        width: 521.82,
        height: 462.37,
    },
});
