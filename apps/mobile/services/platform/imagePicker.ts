import * as ImagePicker from 'expo-image-picker';

/**
 * Platform adapter for choosing a payment screenshot from the phone's gallery (iOS-readiness rule #2).
 * expo-image-picker works on Android and iOS, so no per-platform code is needed.
 */
export interface PickedImage {
  uri: string;
  mimeType: string;
  fileName: string;
}

export async function pickProofImage(): Promise<PickedImage | null> {
  const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
  if (!perm.granted) throw new Error('Allow photo access to attach a payment screenshot.');
  const res = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], quality: 0.7, allowsEditing: false });
  if (res.canceled || !res.assets?.length) return null;
  const a = res.assets[0];
  const mimeType: string = a.mimeType && a.mimeType.startsWith('image/') ? a.mimeType : 'image/jpeg';
  const ext = mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'jpg';
  return { uri: a.uri, mimeType, fileName: `payment-proof.${ext}` };
}
