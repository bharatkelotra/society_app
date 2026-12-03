import type { MemberDto } from '@society/shared';
import { useState } from 'react';
import { ActivityIndicator, FlatList, View } from 'react-native';
import { useMemberList } from '../services/api/members';
import { MemberRow } from './MemberRow';
import { colors, spacing } from './theme';
import { EmptyState, Input } from './ui';

/** Search-and-pick list of ACTIVE members (used to choose a master). */
export function MemberPicker({ excludeId, onPick }: { excludeId?: string; onPick: (m: MemberDto) => void }) {
  const [q, setQ] = useState('');
  const query = useMemberList({ q: q.trim() || undefined, status: 'ACTIVE' });
  const items = (query.data?.pages.flatMap((p) => p.data) ?? []).filter((m) => m.id !== excludeId);
  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.lg, paddingBottom: 0 }}>
        <Input label="Search by name, code or mobile" value={q} onChangeText={setQ} autoCapitalize="none" />
      </View>
      {query.isLoading ? (
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(m) => m.id}
          renderItem={({ item }) => <MemberRow member={item} onPress={() => onPick(item)} />}
          onEndReached={() => query.hasNextPage && query.fetchNextPage()}
          ListEmptyComponent={<EmptyState title="No members found" />}
        />
      )}
    </View>
  );
}
