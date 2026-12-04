import { Stack } from 'expo-router';
import { t } from '../i18n';
import { useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Button, Card, EmptyState, ErrorText, Input, MoneyText, Row } from '../components/ui';
import { ApiError } from '../services/api/client';
import { useGenerateSnapshot, useSnapshots } from '../services/api/ledger';
import { addMonths, formatMonth } from '../utils/collections';
import { useAuth } from '../store/auth';
import { newIdempotencyKey } from '../utils/id';
import { todayYmd } from '../utils/dates';

/** Admin: month-end positions. Each is saved once and never changes; running a month again adds a new version. */
export default function Snapshots() {
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const query = useSnapshots();
  const generate = useGenerateSnapshot();
  const lastMonth = addMonths(`${todayYmd().slice(0, 7)}-01`, -1).slice(0, 7);
  const [month, setMonth] = useState(lastMonth);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());
  const run = async () => {
    setError(null);
    try {
      await generate.mutateAsync({ month, key: keyRef.current });
      keyRef.current = newIdempotencyKey();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    }
  };
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Month-end snapshots') }} />
      {isAdmin ? (
      <Card>
        <Input label="Month (YYYY-MM)" autoCapitalize="none" value={month} onChangeText={(v) => { setMonth(v); keyRef.current = newIdempotencyKey(); }} />
        <ErrorText>{error}</ErrorText>
        <Button title="Generate snapshot" loading={generate.isPending} disabled={!/^\d{4}-\d{2}$/.test(month)} onPress={() => void run()} />
        <Text style={{ color: colors.muted, marginTop: spacing.sm }}>Only a finished month can be saved. A saved snapshot never changes.</Text>
      </Card>
      ) : null}
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.data?.length === 0 ? <EmptyState title="No snapshots yet" /> : null}
      {query.data?.map((s) => (
        <Card key={s.id}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
            {formatMonth(`${s.month}-01`)} <Badge label={`VERSION ${s.version}`} tone="muted" />
          </Text>
          <Row label="Cash at start" value={<MoneyText amount={s.openingCash} />} />
          <Row label="Contributions" value={<MoneyText amount={s.collectionsReceived} />} />
          <Row label="Penalties" value={<MoneyText amount={s.penaltiesReceived} />} />
          <Row label="Loan principal received" value={<MoneyText amount={s.emiPrincipalReceived} />} />
          <Row label="Loan interest received" value={<MoneyText amount={s.emiInterestReceived} />} />
          <Row label="Other income" value={<MoneyText amount={s.otherIncome} />} />
          <Row label="Loans paid out" value={<MoneyText amount={s.loansDisbursed} />} />
          <Row label="Expenses" value={<MoneyText amount={s.expensesPaid} />} />
          <Row label="Other payments" value={<MoneyText amount={s.otherPayments} />} />
          {Number(s.openingBalanceEntries) !== 0 ? <Row label="Opening balance entered" value={<MoneyText amount={s.openingBalanceEntries} />} /> : null}
          {Number(s.adjustmentsNet) !== 0 ? <Row label="Adjustments (net)" value={<MoneyText amount={s.adjustmentsNet} />} /> : null}
          {Number(s.reversalsNet) !== 0 ? <Row label="Reversals (net)" value={<MoneyText amount={s.reversalsNet} />} /> : null}
          <Row label="Cash at end" value={<MoneyText amount={s.closingCash} style={{ fontWeight: '700' }} />} />
          <Row label="Loans still owed" value={<MoneyText amount={s.outstandingPrincipal} />} />
        </Card>
      ))}
    </ScrollView>
  );
}
