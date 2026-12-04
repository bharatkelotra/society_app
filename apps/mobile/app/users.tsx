import { Stack, useRouter } from 'expo-router';
import { t } from '../i18n';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Card, EmptyState, ErrorText } from '../components/ui';
import { useUsers } from '../services/api/members';

export default function Users() {
  const router = useRouter();
  const query = useUsers();
  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Users & roles') }} />
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.length === 0 ? <EmptyState title="No users" /> : null}
      {query.data?.map((u) => (
        <Pressable key={u.id} onPress={() => router.push({ pathname: '/user/[id]', params: { id: u.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' }}>
              <Text style={{ fontWeight: '600', color: colors.text }}>{u.member?.name ?? u.mobileNumber}</Text>
              {u.status === 'INACTIVE' ? <Badge label="DISABLED" tone="danger" /> : null}
              {u.mustChangePassword ? <Badge label="TEMP PASSWORD" tone="warn" /> : null}
            </View>
            <Text style={{ color: colors.muted, marginTop: 2 }}>
              {u.mobileNumber} · {u.roles.join(', ')}
              {u.canRecordPayments ? ' · can record payments' : ''}
            </Text>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
