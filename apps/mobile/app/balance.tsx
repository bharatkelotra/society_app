import { Stack, useRouter } from 'expo-router';
import { t } from '../i18n';
import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Button, Card, ErrorText, MoneyText, Row } from '../components/ui';
import { useBalance, useReconciliation } from '../services/api/ledger';
import { formatInr } from '../utils/money';

/** Admin: where the society's money stands. Cash and loans owed are kept apart: a loan owed is never cash. */
export default function Balance() {
  const router = useRouter();
  const query = useBalance();
  const [check, setCheck] = useState(false);
  const recon = useReconciliation(check);
  const b = query.data;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Society balance') }} />
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {b ? (
        <>
          <Card>
            <Text style={{ color: colors.muted }}>Cash in hand</Text>
            <MoneyText amount={b.cashBalance} style={{ fontSize: 30, fontWeight: '700', color: colors.text }} />
            <Text style={{ color: colors.muted, marginTop: spacing.xs }}>Available for a new loan: {formatInr(b.availableForLoans)}</Text>
          </Card>
          <Card>
            <Text style={{ color: colors.muted }}>Owed to the society on loans (not cash)</Text>
            <MoneyText amount={b.loanPrincipalOutstanding} style={{ fontSize: 22, fontWeight: '700', color: colors.text }} />
            <Text style={{ color: colors.muted, marginTop: spacing.xs }}>{b.runningLoans} running {b.runningLoans === 1 ? 'loan' : 'loans'}</Text>
          </Card>
          <Card>
            <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Money in</Text>
            <Row label="Opening balance" value={<MoneyText amount={b.totals.openingBalance} />} />
            <Row label="Monthly contributions" value={<MoneyText amount={b.totals.collections} />} />
            <Row label="Late penalties" value={<MoneyText amount={b.totals.penalties} />} />
            <Row label="Loan principal received" value={<MoneyText amount={b.totals.emiPrincipal} />} />
            <Row label="Loan interest received" value={<MoneyText amount={b.totals.emiInterest} />} />
            <Row label="Other income" value={<MoneyText amount={b.totals.otherIncome} />} />
            <Text style={{ fontWeight: '600', color: colors.text, marginVertical: spacing.sm }}>Money out</Text>
            <Row label="Loans paid out" value={<MoneyText amount={b.totals.loansDisbursed} />} />
            <Row label="Expenses" value={<MoneyText amount={b.totals.expenses} />} />
            <Row label="Other payments" value={<MoneyText amount={b.totals.otherPayments} />} />
            {Number(b.totals.adjustmentsNet) !== 0 ? <Row label="Adjustments (net)" value={<MoneyText amount={b.totals.adjustmentsNet} />} /> : null}
          </Card>
        </>
      ) : null}

      <Button title="Expenses" variant="secondary" onPress={() => router.push('/expenses')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="All transactions" variant="secondary" onPress={() => router.push('/ledger')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="Month-end snapshots" variant="secondary" onPress={() => router.push('/snapshots')} />
      <Text style={{ height: spacing.lg }} />

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.xs }}>Check the books</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>Compares cash, payments, loans and expenses with the ledger.</Text>
        <Button title={recon.isFetching ? 'Checking…' : 'Run check'} variant="secondary" loading={recon.isFetching} onPress={() => (check ? void recon.refetch() : setCheck(true))} />
        {recon.isError ? <ErrorText>{(recon.error as Error).message}</ErrorText> : null}
        {recon.data ? (
          <View style={{ marginTop: spacing.md, alignItems: 'flex-start' }}>
            <Badge label={recon.data.ok ? 'ALL CHECKS PASSED' : 'MISMATCH FOUND'} tone={recon.data.ok ? 'success' : 'danger'} />
            {recon.data.checks.map((c) => (
              <View key={c.code} style={{ marginTop: spacing.sm }}>
                <Text style={{ color: c.ok ? colors.text : colors.danger }}>
                  {c.ok ? '✓' : '✗'} {c.label}
                </Text>
                {!c.ok ? <Text style={{ color: colors.danger }}>Expected {formatInr(c.expected)}, found {formatInr(c.actual)} (difference {formatInr(c.difference)})</Text> : null}
              </View>
            ))}
          </View>
        ) : null}
      </Card>
    </ScrollView>
  );
}
