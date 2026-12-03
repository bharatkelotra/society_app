import type { LoanStatus } from '@society/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, ScrollView, View } from 'react-native';
import { LoanRow } from '../../components/LoanRow';
import { colors, spacing } from '../../components/theme';
import { Button, Chip, EmptyState, ErrorText } from '../../components/ui';
import { useLoans } from '../../services/api/loans';
import { useAuth } from '../../store/auth';

const FILTERS: { label: string; value?: LoanStatus }[] = [
  { label: 'All' },
  { label: 'Requested', value: 'REQUESTED' },
  { label: 'Approved', value: 'APPROVED' },
  { label: 'Active', value: 'DISBURSED' },
  { label: 'Closed', value: 'CLOSED' },
];

/** Admin: every loan and the "New loan" button. Masters and members: the loans they are allowed to see. */
export default function Loans() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const [status, setStatus] = useState<LoanStatus | undefined>(undefined);
  const query = useLoans({ status });
  const loans = query.data?.data ?? [];

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <View style={{ padding: spacing.lg, paddingBottom: spacing.sm }}>
        {isAdmin ? (
          <View style={{ marginBottom: spacing.sm }}>
            <Button title="New loan" onPress={() => router.push('/loan/new')} />
          </View>
        ) : null}
        <View style={{ marginBottom: spacing.sm }}>
          <Button title="Loan payments" variant="secondary" onPress={() => router.push('/loan-payments')} />
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ flexGrow: 0 }}>
          {FILTERS.map((f) => (
            <Chip key={f.label} label={f.label} selected={status === f.value} onPress={() => setStatus(f.value)} />
          ))}
        </ScrollView>
      </View>
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.isLoading ? (
        <ActivityIndicator style={{ marginTop: spacing.xl }} color={colors.primary} />
      ) : (
        <FlatList
          data={loans}
          keyExtractor={(l) => l.id}
          renderItem={({ item }) => <LoanRow loan={item} onPress={() => router.push({ pathname: '/loan/[id]', params: { id: item.id } })} />}
          refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
          ListEmptyComponent={<EmptyState title="No loans" hint={isAdmin ? 'Tap "New loan" to create one.' : 'You have no loans.'} />}
        />
      )}
    </View>
  );
}
