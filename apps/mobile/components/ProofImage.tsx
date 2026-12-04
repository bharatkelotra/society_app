import { File, Paths } from 'expo-file-system';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Image, Pressable, View } from 'react-native';
import { Text } from './AppText';
import { API_URL, session } from '../services/api/client';
import { colors } from './theme';

/**
 * Shows a payment screenshot. The server only serves it to signed-in people who may see the payment, so it is
 * downloaded with the bearer token into the app cache and displayed from there (never a public URL).
 */
export function ProofImage({ paymentId, kind = 'payments' }: { paymentId: string; kind?: 'payments' | 'loan-payments' | 'expenses' }) {
  const [uri, setUri] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setUri(null);
    setFailed(false);
    (async () => {
      try {
        // A fresh file name per attempt avoids reusing a half-written file from an earlier try.
        const dest = new File(Paths.cache, `payment-proof-${paymentId}-${attempt}.img`);
        if (dest.exists) dest.delete();
        const file = await File.downloadFileAsync(`${API_URL}/${kind}/${paymentId}/proof`, dest, {
          headers: { Authorization: `Bearer ${session.getAccessToken() ?? ''}` },
        });
        if (!cancelled) setUri(file.uri);
      } catch (e) {
        if (__DEV__) console.warn('[proof] download failed', paymentId, e);
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [paymentId, attempt]);

  if (failed) {
    return (
      <Pressable accessibilityRole="button" onPress={() => setAttempt((n) => n + 1)}>
        <Text style={{ color: colors.muted }}>The screenshot could not be loaded. </Text>
        <Text style={{ color: colors.primary, fontWeight: '600', marginTop: 4 }}>Tap to try again</Text>
      </Pressable>
    );
  }
  if (!uri) {
    return (
      <View style={{ height: 120, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }
  return <Image source={{ uri }} style={{ height: 360, borderRadius: 10, backgroundColor: colors.border }} resizeMode="contain" />;
}
