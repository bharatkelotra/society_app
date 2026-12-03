import * as SecureStore from 'expo-secure-store';

/**
 * Platform adapter (iOS-readiness rule #2): screens never import expo-secure-store directly.
 * expo-secure-store works on Android and iOS, so no per-platform code is needed today.
 */
export const secureStorage = {
  get: (key: string): Promise<string | null> => SecureStore.getItemAsync(key),
  set: (key: string, value: string): Promise<void> => SecureStore.setItemAsync(key, value),
  remove: (key: string): Promise<void> => SecureStore.deleteItemAsync(key),
};
