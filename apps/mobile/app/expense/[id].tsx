import { Stack, useLocalSearchParams } from 'expo-router';
import { t } from '../../i18n';
import { useState } from 'react';
import { ActivityIndicator, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { ProofImage } from '../../components/ProofImage';
import { colors, spacing } from '../../components/theme';
import { Badge, Button, Card, ErrorText, Input, MoneyText, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useExpense, useReverseExpense } from '../../services/api/ledger';
import { useAuth } from '../../store/auth';
import { formatDate } from '../../utils/dates';

export default function ExpenseDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const query = useExpense(id);
  const reverse = useReverseExpense(id);
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  const e = query.data;
  if (!e) return <ErrorText>{(query.error as Error | null)?.message ?? 'Expense not found'}</ErrorText>;

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Expense') }} />
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
          {e.category.name} {e.status === 'REVERSED' ? <Badge label="REVERSED" tone="muted" /> : null}
        </Text>
        <Row label="Amount" value={<MoneyText amount={e.amount} style={{ fontWeight: '700' }} />} />
        <Row label="Date" value={formatDate(e.expenseDate)} />
        {e.payee ? <Row label="Paid to" value={e.payee} /> : null}
        <Row label="For" value={e.description} />
        {e.reversalReason ? <Row label="Reversed because" value={e.reversalReason} /> : null}
      </Card>
      {e.hasProof ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Bill</Text>
          <ProofImage paymentId={e.id} kind="expenses" />
        </Card>
      ) : null}
      {isAdmin && e.status === 'POSTED' ? (
        asking ? (
          <Card>
            <Input label="Why is it being reversed?" value={reason} onChangeText={setReason} />
            <ErrorText>{error}</ErrorText>
            <Button
              title="Reverse the expense"
              variant="danger"
              loading={reverse.isPending}
              disabled={reason.trim().length < 3}
              onPress={() =>
                void reverse.mutateAsync(reason.trim()).then(
                  () => setAsking(false),
                  (err) => setError(err instanceof ApiError ? err.message : 'Something went wrong.'),
                )
              }
            />
            <Text style={{ height: spacing.sm }} />
            <Button title="Back" variant="secondary" onPress={() => setAsking(false)} />
          </Card>
        ) : (
          <Button title="Reverse this expense" variant="danger" onPress={() => setAsking(true)} />
        )
      ) : null}
    </ScrollView>
  );
}
