import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { Badge, Button, Card, EmptyState, ErrorText, Input, MoneyText, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useLoanDues, useReverseDisbursement } from '../../services/api/loan-payments';
import { useLoan, useLoanAction, useLoanCash } from '../../services/api/loans';
import { useAuth } from '../../store/auth';
import { formatMonth } from '../../utils/collections';
import { formatDate } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';
import { LOAN_STATUS_LABEL, LOAN_STATUS_TONE, TERM_LABEL } from '../../utils/loans';
import { formatInr } from '../../utils/money';

export default function LoanDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const query = useLoan(id);
  const approve = useLoanAction(id, 'approve');
  const reject = useLoanAction(id, 'reject');
  const cancel = useLoanAction(id, 'cancel');
  const disburse = useLoanAction(id, 'disburse');
  const cash = useLoanCash(isAdmin && query.data?.status === 'APPROVED');
  const dues = useLoanDues(id, query.data?.status === 'DISBURSED' || query.data?.status === 'CLOSED');
  const reverseDisb = useReverseDisbursement(id);
  const [mode, setMode] = useState<'none' | 'reject' | 'cancel' | 'reverseDisbursement'>('none');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());

  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  if (query.isError || !query.data) return <EmptyState title="Loan not found" hint="It may not exist or you may not have access to it." />;
  const l = query.data;
  const busy = approve.isPending || reject.isPending || cancel.isPending || disburse.isPending || reverseDisb.isPending;
  const firstUnpaid = (dues.data ?? []).find((d) => d.status === 'PENDING');

  const run = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      keyRef.current = newIdempotencyKey();
      setMode('none');
      setReason('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  const confirmApprove = () =>
    Alert.alert('Approve loan?', `Approve ${formatInr(l.principalAmount)} for ${l.beneficiary.name}. No money moves until you disburse it.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: () => void run(() => approve.mutateAsync({ key: keyRef.current })) },
    ]);

  const confirmDisburse = () =>
    Alert.alert(
      'Disburse loan?',
      `Pay out ${formatInr(l.principalAmount)} to ${l.beneficiary.name}. This reduces the society's cash${
        cash.data ? ` (available now ${formatInr(cash.data.availableCash)})` : ''
      } and cannot be undone from here.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Disburse', style: 'destructive', onPress: () => void run(() => disburse.mutateAsync({ key: keyRef.current })) },
      ],
    );

  // Everyone can see this loan; only the Admin, the borrower, their master or the responsible master can pay (D-089).
  const canPay = isAdmin || (!!user?.memberId && [l.beneficiary.id, l.beneficiaryMasterId, l.responsibleMaster.id].includes(user.memberId));
  const canRestructure = isAdmin && (l.status === 'APPROVED' || l.status === 'DISBURSED');

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t(l.loanNumber) }} />
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
          {l.beneficiary.name} <Badge label={LOAN_STATUS_LABEL[l.status]} tone={LOAN_STATUS_TONE[l.status]} />
        </Text>
        <Row label="Loan amount" value={<MoneyText amount={l.principalAmount} style={{ fontWeight: '700' }} />} />
        <Row label="Accounts" value={String(l.accountCount)} />
        <Row label="Minimum principal / month" value={<MoneyText amount={l.emiAmount} />} />
        <Row label="Interest" value={`${l.interestRateMonthly}% a month on the remaining principal`} />
        <Row label="Months at the minimum" value={String(l.expectedInstallments)} />
        {l.status === 'DISBURSED' ? (
          <>
            <Row label="Principal outstanding" value={<MoneyText amount={l.outstandingPrincipal} />} />
            <Row label="Interest on the principal now" value={<MoneyText amount={l.monthlyInterest} />} />
          </>
        ) : null}
        <Row label="Responsible master" value={l.responsibleMaster.name} />
        <Row label="Requested" value={formatDate(l.loanDate)} />
        {l.disbursementDate ? <Row label="Paid out on" value={formatDate(l.disbursementDate)} /> : null}
        {l.firstDueDate ? <Row label="First due date" value={formatDate(l.firstDueDate)} /> : null}
        {l.notes ? <Row label="Notes" value={l.notes} /> : null}
        {l.rejectionReason ? <Row label="Rejected because" value={l.rejectionReason} /> : null}
        {l.cancellationReason ? <Row label="Cancelled because" value={l.cancellationReason} /> : null}
        {l.foreclosedAt ? <Row label="Closed early because" value={l.foreclosureReason ?? ''} /> : null}
      </Card>

      {(l.status === 'DISBURSED' || l.status === 'CLOSED') && (dues.data?.length ?? 0) > 0 ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Monthly dues</Text>
          {dues.data!.map((d) => (
            <View key={d.id} style={{ paddingVertical: spacing.xs, borderTopWidth: 1, borderTopColor: colors.border }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ color: colors.text, fontWeight: '600' }}>{formatMonth(d.dueMonth)}</Text>
                <Badge
                  label={d.status === 'PAID' ? 'PAID' : d.status === 'CANCELLED' ? 'CLOSED' : d.payment ? 'AWAITING APPROVAL' : d.overdue ? 'OVERDUE' : 'DUE'}
                  tone={d.status === 'PAID' ? 'success' : d.status === 'CANCELLED' ? 'muted' : d.payment ? 'warn' : d.overdue ? 'danger' : 'warn'}
                />
              </View>
              {d.status === 'PAID' ? (
                <Text style={{ color: colors.muted }}>
                  Paid interest {formatInr(d.interestPaid)} + principal {formatInr(d.principalPaid)}
                  {Number(d.penaltyPaid) > 0 ? ` + penalty ${formatInr(d.penaltyPaid)}` : ''}
                </Text>
              ) : d.status === 'PENDING' ? (
                <Text style={{ color: colors.muted }}>
                  Interest {formatInr(d.interestDue)} + minimum principal {formatInr(d.principalDue)} · last date {formatDate(d.dueDate)}
                  {Number(d.penaltyDue) > 0 ? ` · penalty so far ${formatInr(d.penaltyDue)}` : ''}
                </Text>
              ) : null}
              {d.payment ? (
                <Button title="View payment" variant="secondary" onPress={() => router.push({ pathname: '/loan-payment/[id]', params: { id: d.payment!.id } })} />
              ) : null}
            </View>
          ))}
          {canPay && firstUnpaid && !firstUnpaid.payment && l.status === 'DISBURSED' ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button
                title={isAdmin ? `Record payment for ${formatMonth(firstUnpaid.dueMonth)}` : `Pay ${formatMonth(firstUnpaid.dueMonth)}`}
                onPress={() =>
                  router.push({
                    pathname: '/loan/pay',
                    params: { dueId: firstUnpaid.id, loanNumber: l.loanNumber, month: firstUnpaid.dueMonth, borrower: l.beneficiary.name },
                  })
                }
              />
            </>
          ) : null}
        </Card>
      ) : null}

      <ErrorText>{error}</ErrorText>

      {isAdmin && mode === 'none' ? (
        <>
          {l.status === 'REQUESTED' ? (
            <>
              <Button title="Approve" onPress={confirmApprove} loading={approve.isPending} disabled={busy} />
              <Text style={{ height: spacing.sm }} />
              <Button title="Reject" variant="danger" onPress={() => setMode('reject')} disabled={busy} />
            </>
          ) : null}
          {l.status === 'APPROVED' ? (
            <>
              {cash.data ? (
                <Card>
                  <Row label="Cash available now" value={<MoneyText amount={cash.data.availableCash} style={{ fontWeight: '700' }} />} />
                  {Number(cash.data.availableCash) < Number(l.principalAmount) ? (
                    <Text style={{ color: colors.danger, marginTop: spacing.xs }}>Not enough cash to disburse this loan yet.</Text>
                  ) : null}
                </Card>
              ) : null}
              <Button title="Disburse" onPress={confirmDisburse} loading={disburse.isPending} disabled={busy} />
            </>
          ) : null}
          {l.status === 'DISBURSED' ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button title="Reverse the disbursement" variant="danger" onPress={() => setMode('reverseDisbursement')} disabled={busy} />
            </>
          ) : null}
          {l.status === 'DISBURSED' ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button
                title="Close the loan early"
                variant="secondary"
                onPress={() => router.push({ pathname: '/loan/foreclose', params: { id: l.id, loanNumber: l.loanNumber, borrower: l.beneficiary.name } })}
              />
            </>
          ) : null}
          {canRestructure ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button title="Restructure terms" variant="secondary" onPress={() => router.push({ pathname: '/loan/restructure', params: { id: l.id } })} />
            </>
          ) : null}
          {l.status === 'REQUESTED' || l.status === 'APPROVED' ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button title="Cancel this loan" variant="danger" onPress={() => setMode('cancel')} disabled={busy} />
            </>
          ) : null}
        </>
      ) : null}

      {isAdmin && mode !== 'none' ? (
        <Card>
          <Input
            label={mode === 'reject' ? 'Reason for rejecting' : mode === 'cancel' ? 'Reason for cancelling' : 'Reason for reversing the disbursement'}
            value={reason}
            onChangeText={setReason}
            multiline
          />
          <Button
            title={mode === 'reject' ? 'Confirm rejection' : mode === 'cancel' ? 'Confirm cancellation' : 'Confirm reversal'}
            variant="danger"
            loading={busy}
            disabled={reason.trim().length < 3}
            onPress={() =>
              void run(() => {
                const input = { reason: reason.trim(), key: keyRef.current };
                return mode === 'reject' ? reject.mutateAsync(input) : mode === 'cancel' ? cancel.mutateAsync(input) : reverseDisb.mutateAsync(input);
              })
            }
          />
          <Text style={{ height: spacing.sm }} />
          <Button title="Back" variant="secondary" onPress={() => setMode('none')} />
        </Card>
      ) : null}

      {l.restructures.length > 0 ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Changes to the terms</Text>
          {l.restructures.map((r) => (
            <Text key={r.id} style={{ color: colors.text, marginBottom: spacing.sm }}>
              {formatDate(r.changedAt.slice(0, 10))} · {r.reason}
              {'\n'}
              <Text style={{ color: colors.muted }}>
                {Object.entries(r.changes)
                  .map(([k, c]) => `${TERM_LABEL[k] ?? k}: ${k === 'responsibleMasterMemberId' ? 'changed' : `${c.from ?? '—'} → ${c.to ?? '—'}`}`)
                  .join('\n')}
              </Text>
            </Text>
          ))}
        </Card>
      ) : null}
    </ScrollView>
  );
}
