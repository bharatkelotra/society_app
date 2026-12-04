import { useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { colors, spacing } from '../../components/theme';
import { Button, Card, ErrorText, MoneyText, Row } from '../../components/ui';
import { useDashboard } from '../../services/api/reports';
import { useAuth } from '../../store/auth';
import { formatMonth } from '../../utils/collections';
import { formatDate } from '../../utils/dates';
import { formatInr } from '../../utils/money';

const Big = ({ label, amount, note }: { label: string; amount: string; note?: string }) => (
  <Card>
    <Text style={{ color: colors.muted }}>{label}</Text>
    <MoneyText amount={amount} style={{ fontSize: 26, fontWeight: '700', color: colors.text }} />
    {note ? <Text style={{ color: colors.muted, marginTop: spacing.xs }}>{note}</Text> : null}
  </Card>
);

/** Role-aware summary. Cash and money owed on loans are always shown apart: a loan owed is never cash. */
export default function Dashboard() {
  const router = useRouter();
  const { user } = useAuth();
  const query = useDashboard();
  const d = query.data;
  const roleLabel = 'Society overview';

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Text style={{ fontSize: 13, color: colors.muted }}>{user?.mobile}</Text>
      <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text, marginBottom: spacing.md }}>{roleLabel}</Text>
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}

      {d?.cash ? (
        <>
          <Big label="Cash in hand" amount={d.cash.cashBalance} note={`Available for a new loan: ${formatInr(d.cash.availableForLoans)}`} />
        </>
      ) : null}

      {d ? (
        <>
          {d.waiting && d.waiting.contributionClaims + d.waiting.loanPaymentClaims + d.waiting.loanRequests > 0 ? (
            <Card>
              <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Waiting for the admin</Text>
              {d.waiting.contributionClaims > 0 ? (
                <Pressable onPress={() => router.push('/payments')}>
                  <Row label="Contribution payments to review" value={String(d.waiting.contributionClaims)} />
                </Pressable>
              ) : null}
              {d.waiting.loanPaymentClaims > 0 ? (
                <Pressable onPress={() => router.push('/loan-payments')}>
                  <Row label="Loan payments to review" value={String(d.waiting.loanPaymentClaims)} />
                </Pressable>
              ) : null}
              {d.waiting.loanRequests > 0 ? <Row label="Loans waiting for approval" value={String(d.waiting.loanRequests)} /> : null}
            </Card>
          ) : null}

          <Card>
            <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Contributions · {formatMonth(d.month)}</Text>
            <Row label="Due" value={<MoneyText amount={d.contributions.expected} />} />
            <Row label="Received" value={<MoneyText amount={d.contributions.paid} />} />
            <Row label="Members yet to pay" value={`${d.contributions.pendingMembers} (${formatInr(d.contributions.pendingAmount)})`} />
            {d.assignedMembers !== null ? <Row label="Members under me (you)" value={String(d.assignedMembers)} /> : null}
            {d.totalContributed !== null ? <Row label="Total you have contributed" value={<MoneyText amount={d.totalContributed} />} /> : null}
          </Card>

          <Card>
            <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Loans (money owed, not cash)</Text>
            <Row label="Running loans" value={String(d.loans.running)} />
            <Row label="Principal still owed" value={<MoneyText amount={d.loans.principalOutstanding} style={{ fontWeight: '700' }} />} />
            <Row label="Overdue" value={d.loans.overdueDues.count ? `${d.loans.overdueDues.count} · ${formatInr(d.loans.overdueDues.amount)}` : 'None'} />
            <Row label="Coming up" value={d.loans.upcomingDues.count ? `${d.loans.upcomingDues.count} · ${formatInr(d.loans.upcomingDues.amount)}` : 'None'} />
            {d.nextLoanDue ? <Row label="Your next loan payment" value={`${formatInr(d.nextLoanDue.amount)} by ${formatDate(d.nextLoanDue.dueDate)}`} /> : null}
          </Card>

          {d.thisMonth ? (
            <Card>
              <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>This month's money</Text>
              <Row label="Loan principal received" value={<MoneyText amount={d.thisMonth.loanPrincipalReceived} />} />
              <Row label="Loan interest received" value={<MoneyText amount={d.thisMonth.loanInterestReceived} />} />
              <Row label="Penalties" value={<MoneyText amount={d.thisMonth.penalties} />} />
              <Row label="Other income" value={<MoneyText amount={d.thisMonth.otherIncome} />} />
              <Row label="Expenses" value={<MoneyText amount={d.thisMonth.expenses} />} />
            </Card>
          ) : null}

          <View style={{ marginTop: spacing.sm }}>
            <Button title="Reports" variant="secondary" onPress={() => router.push('/reports')} />
            <Text style={{ height: spacing.sm }} />
            <Button title="Society balance" variant="secondary" onPress={() => router.push('/balance')} />
            {user?.memberId ? (
              <>
                <Text style={{ height: spacing.sm }} />
                <Button title="My history" variant="secondary" onPress={() => router.push(`/member/${user.memberId}`)} />
              </>
            ) : null}
          </View>
        </>
      ) : null}
    </ScrollView>
  );
}
