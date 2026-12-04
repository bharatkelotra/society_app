import { Stack, useRouter } from 'expo-router';
import { t } from '../i18n';
import { ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import { Text } from '../components/AppText';
import { MemberRow } from '../components/MemberRow';
import { colors, spacing } from '../components/theme';
import { Card, EmptyState, ErrorText } from '../components/ui';
import { useMasters } from '../services/api/members';

export default function Masters() {
  const router = useRouter();
  const query = useMasters();
  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Master members') }} />
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.length === 0 ? <EmptyState title="No master members yet" hint="Mark a member as a master or assign one to a member." /> : null}
      {query.data?.map(({ master, members }) => (
        <Card key={master.id} style={{ padding: 0, overflow: 'hidden' }}>
          <MemberRow member={master} onPress={() => router.push(`/member/${master.id}`)} />
          <Text style={{ color: colors.muted, padding: spacing.md, paddingBottom: spacing.xs }}>
            {members.length} {members.length === 1 ? 'member' : 'members'} assigned
          </Text>
          {members.map((m) => (
            <MemberRow key={m.id} member={m} onPress={() => router.push(`/member/${m.id}`)} />
          ))}
        </Card>
      ))}
    </ScrollView>
  );
}
