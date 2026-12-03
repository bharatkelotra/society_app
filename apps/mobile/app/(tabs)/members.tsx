import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { MemberRow } from '../../components/MemberRow';
import { colors, spacing } from '../../components/theme';
import { Button, Chip, EmptyState, ErrorText, Input } from '../../components/ui';
import { MemberFilters, useMemberList } from '../../services/api/members';
import { useAuth } from '../../store/auth';

type StatusFilter = 'ALL' | 'ACTIVE' | 'INACTIVE';

export default function Members() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const [q, setQ] = useState('');
  const [status, setStatus] = useState<StatusFilter>('ACTIVE');
  const [mastersOnly, setMastersOnly] = useState(false);

  const filters: MemberFilters = {
    q: q.trim() || undefined,
    status: status === 'ALL' ? undefined : status,
    isMaster: mastersOnly ? true : undefined,
  };
  const query = useMemberList(filters);
  const items = query.data?.pages.flatMap((p) => p.data) ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.lg, paddingBottom: spacing.sm }}>
        <Input label="Search by name, code or mobile" value={q} onChangeText={setQ} autoCapitalize="none" />
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.sm }}>
          {(['ACTIVE', 'INACTIVE', 'ALL'] as StatusFilter[]).map((s) => (
            <Chip key={s} label={s === 'ALL' ? 'All' : s === 'ACTIVE' ? 'Active' : 'Inactive'} selected={status === s} onPress={() => setStatus(s)} />
          ))}
          <Chip label="Masters only" selected={mastersOnly} onPress={() => setMastersOnly((v) => !v)} />
        </ScrollView>
        {isAdmin ? <Button title="Add member" onPress={() => router.push('/member/form')} /> : null}
      </View>

      {query.isLoading ? (
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />
      ) : query.isError ? (
        <View style={{ padding: spacing.lg }}>
          <ErrorText>{(query.error as Error).message}</ErrorText>
          <Button title="Retry" variant="secondary" onPress={() => void query.refetch()} />
        </View>
      ) : (
        <FlatList
          data={items}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <MemberRow member={item} onPress={() => router.push(`/member/${item.id}`)} />}
          onEndReached={() => query.hasNextPage && !query.isFetchingNextPage && void query.fetchNextPage()}
          onEndReachedThreshold={0.4}
          refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
          ListEmptyComponent={<EmptyState title="No members found" hint={isAdmin ? 'Tap "Add member" to create one.' : undefined} />}
          ListFooterComponent={query.isFetchingNextPage ? <ActivityIndicator color={colors.primary} style={{ margin: spacing.lg }} /> : undefined}
        />
      )}
    </View>
  );
}
