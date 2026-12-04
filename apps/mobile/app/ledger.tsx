import type { LedgerEntryDto, LedgerTypeName } from '@society/shared';
import { t } from '../i18n';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Button, Card, Chip, EmptyState, ErrorText, Input, MoneyText } from '../components/ui';
import { ApiError } from '../services/api/client';
import { useLedger, useReverseEntry } from '../services/api/ledger';
import { useAuth } from '../store/auth';
import { formatDate } from '../utils/dates';

const TYPE_LABEL: Record<LedgerTypeName, string> = {
  OPENING_BALANCE: 'Opening balance',
  COLLECTION: 'Contribution',
  PENALTY: 'Late penalty',
  EMI_RECEIPT: 'Loan payment',
  OTHER_INCOME: 'Other income',
  LOAN_DISBURSEMENT: 'Loan paid out',
  EXPENSE: 'Expense',
  OTHER_PAYMENT: 'Other payment',
  ADJUSTMENT: 'Adjustment',
  REVERSAL: 'Reversal',
};
const MANUAL: LedgerTypeName[] = ['OTHER_INCOME', 'OTHER_PAYMENT', 'ADJUSTMENT'];
const FILTERS: { label: string; type?: LedgerTypeName; direction?: 'IN' | 'OUT' }[] = [
  { label: 'All' },
  { label: 'Money in', direction: 'IN' },
  { label: 'Money out', direction: 'OUT' },
  { label: 'Expenses', type: 'EXPENSE' },
  { label: 'Loans', type: 'LOAN_DISBURSEMENT' },
  { label: 'Other', type: 'OTHER_INCOME' },
];

/** Admin: every ledger entry, newest first. Manual entries (other income/payment/adjustment) can be added and reversed here. */
export default function Ledger() {
  const router = useRouter();
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const [f, setF] = useState(0);
  const query = useLedger({ type: FILTERS[f].type, direction: FILTERS[f].direction });
  const reverse = useReverseEntry();
  const [open, setOpen] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const doReverse = async (e: LedgerEntryDto) => {
    setError(null);
    try {
      await reverse.mutateAsync({ id: e.id, reason: reason.trim() });
      setOpen(null);
      setReason('');
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Something went wrong.');
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('All transactions') }} />
      {isAdmin ? <Button title="Add other income, payment or adjustment" variant="secondary" onPress={() => router.push('/ledger-entry/new')} /> : null}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginVertical: spacing.md }}>
        {FILTERS.map((x, i) => (
          <Chip key={x.label} label={x.label} selected={f === i} onPress={() => setF(i)} />
        ))}
      </ScrollView>
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.data.length === 0 ? <EmptyState title="No transactions" /> : null}
      {query.data?.data.map((e) => (
        <Card key={e.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View style={{ flexShrink: 1 }}>
              <Text style={{ fontWeight: '600', color: colors.text }}>{TYPE_LABEL[e.type]}</Text>
              <Text style={{ color: colors.muted, marginTop: 2 }}>
                {formatDate(e.transactionDate)}
                {e.description ? ` · ${e.description}` : ''}
              </Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <MoneyText amount={`${e.direction === 'IN' ? '' : '-'}${e.amount}`} style={{ fontWeight: '600', color: e.direction === 'IN' ? colors.text : colors.danger }} />
              {e.status === 'REVERSED' ? <Badge label="REVERSED" tone="muted" /> : null}
            </View>
          </View>
          {isAdmin && MANUAL.includes(e.type) && e.status === 'POSTED' ? (
            open === e.id ? (
              <View style={{ marginTop: spacing.sm }}>
                <Input label="Why reverse it?" value={reason} onChangeText={setReason} />
                <ErrorText>{error}</ErrorText>
                <Button title="Reverse" variant="danger" loading={reverse.isPending} disabled={reason.trim().length < 3} onPress={() => void doReverse(e)} />
              </View>
            ) : (
              <View style={{ marginTop: spacing.sm }}>
                <Button
                  title="Reverse"
                  variant="secondary"
                  onPress={() => {
                    setOpen(e.id);
                    setError(null);
                  }}
                />
              </View>
            )
          ) : null}
        </Card>
      ))}
    </ScrollView>
  );
}
