import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Stack, useRouter, useSegments } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { colors } from '../components/theme';
import { AuthProvider, useAuth } from '../store/auth';
import { getLang, Lang, loadLang, onLangChange } from '../i18n';

/** Redirects between the signed-out stack, the forced password change, and the main tabs. */
function AuthGate() {
  const { status, user } = useAuth();
  const segments = useSegments();
  const router = useRouter();

  useEffect(() => {
    if (status === 'loading') return;
    const segs = segments as string[];
    const group = segs[0] ?? '';
    const screen = segs[1] ?? '';
    if (status === 'signedOut') {
      if (group !== '(auth)' || screen === 'change-password') router.replace('/(auth)/login');
    } else if (user?.mustChangePassword) {
      if (screen !== 'change-password') router.replace('/(auth)/change-password');
    } else if (group === '(auth)') {
      router.replace('/(tabs)');
    }
  }, [status, user, segments, router]);

  if (status === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg }}>
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }
  return (
    <Stack screenOptions={{ headerStyle: { backgroundColor: colors.card }, headerTitleStyle: { color: colors.text } }}>
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="(auth)" options={{ headerShown: false }} />
    </Stack>
  );
}

export default function RootLayout() {
  // Changing the language redraws the whole app (the screens are keyed by language).
  const [lang, setLang] = useState<Lang>(getLang());
  useEffect(() => {
    const off = onLangChange(() => setLang(getLang()));
    void loadLang();
    return off;
  }, []);
  const [client] = useState(
    () => new QueryClient({ defaultOptions: { queries: { retry: 1, staleTime: 15_000 } } }),
  );
  return (
    <QueryClientProvider client={client}>
      <AuthProvider>
        <StatusBar style="auto" />
        <AuthGate key={lang} />
      </AuthProvider>
    </QueryClientProvider>
  );
}
