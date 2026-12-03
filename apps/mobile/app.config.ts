import type { ExpoConfig } from 'expo/config';

/**
 * Android is the only released platform for v1 (decision D-025). The `ios` block is kept so iOS can be
 * added later without restructuring; it is NOT built or submitted. Replace the placeholder bundle id then.
 */
const config: ExpoConfig = {
  name: 'Society Manager',
  slug: 'society-manager',
  scheme: 'societyapp',
  version: '0.1.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  userInterfaceStyle: 'automatic',
  plugins: [
    'expo-router',
    'expo-secure-store',
    ['expo-image-picker', { photosPermission: 'Allow Society Manager to access your photos so you can attach a payment screenshot.', cameraPermission: false, microphonePermission: false }],
    ['expo-splash-screen', { image: './assets/splash-icon.png', resizeMode: 'contain', backgroundColor: '#ffffff' }],
  ],
  experiments: { typedRoutes: true },
  android: {
    package: 'com.societyapp.manager',
    versionCode: 1,
    adaptiveIcon: {
      backgroundColor: '#E6F4FE',
      foregroundImage: './assets/android-icon-foreground.png',
      backgroundImage: './assets/android-icon-background.png',
      monochromeImage: './assets/android-icon-monochrome.png',
    },
    predictiveBackGestureEnabled: false,
  },
  ios: {
    // Deferred (D-025). Kept for future use; do not build.
    bundleIdentifier: 'com.societyapp.manager',
    supportsTablet: false,
  },
  extra: {
    apiUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://10.0.2.2:3000/api/v1',
  },
};

export default config;
