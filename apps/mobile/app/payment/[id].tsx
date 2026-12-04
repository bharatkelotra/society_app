import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { ProofImage } from '../../components/ProofImage';
import { Badge, Button, Card, EmptyState, ErrorText, Input, MoneyText, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useApproveBatch, usePayment, usePaymentAction, usePayments } from '../../services/api/collections';
import { useReceiptOfPayment } from '../../services/api/receipts';
import { useAuth } from '../../store/auth';
import { formatMonth, MODE_LABEL, PAYMENT_STATUS_LABEL } from '../../utils/collections';
import { formatDate } from '../../utils/dates';
import { formatInr } from '../../utils/money';
import { newIdempotencyKey } from '../../utils/id';

const TONE = { PENDING_APPROVAL: 'warn', CONFIRMED: 'success', REJECTED: 'danger', CANCELLED: 'muted', REVERSED: 'danger' } as const;

export default function PaymentDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const query = usePayment(id);
  const receipt = useReceiptOfPayment(id, query.data?.status === 'CONFIRMED' || query.data?.status === 'REVERSED');
  const approve = usePaymentAction(id, 'approve');
  const reject = usePaymentAction(id, 'reject');
  const cancel = usePaymentAction(id, 'cancel');
  const reverse = usePaymentAction(id, 'reverse');
  // Payments submitted together (a master paying for several members) can be approved in one tap by the admin.
  const batchQuery = usePayments({ batchId: query.data?.batchId ?? undefined }, !!query.data?.batchId && isAdmin);
  const approveBatch = useApproveBatch(query.data?.batchId);
  const batchPending = (batchQuery.data?.data ?? []).filter((x) => x.status === 'PENDING_APPROVAL');
  const batchTotal = batchPending.reduce((sum, x) => sum + Math.round(Number(x.totalAmount) * 100), 0) / 100;
  const batchPenalty = batchPending.reduce((sum, x) => sum + Math.round(Number(x.penaltyAmount) * 100), 0) / 100;
  // Admin: adjust the late penalty while approving (D-056).
  const [penaltyText, setPenaltyText] = useState<string | null>(null);
  const [penaltyReason, setPenaltyReason] = useState('');
  const [reason, setReason] = useState('');
  const [mode, setMode] = useState<'none' | 'reject' | 'reverse'>('none');
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());

  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  if (query.isError || !query.data) return <EmptyState title="Payment not found" hint="It may not exist or you may not have access to it." />;
  const p = query.data;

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

  const confirmApproveBatch = () =>
    Alert.alert(
      `Approve ${batchPending.length} payments?`,
      `Confirm that ${formatInr(batchTotal.toFixed(2))}${batchPenalty > 0 ? ` (including ${formatInr(batchPenalty.toFixed(2))} late penalty)` : ''} was received for ${batchPending.length} members. This adds it to the society's cash.`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Approve all', onPress: () => void run(() => approveBatch.mutateAsync({ key: keyRef.current })) },
      ],
    );

const penaltyShown = penaltyText ?? p.penaltyAmount;
  const penaltyChanged = penaltyText !== null && penaltyText.trim() !== '' && Number(penaltyText).toFixed(2) !== p.penaltyComputed;
  const totalShown = (Math.round(Number(p.amount) * 100) + Math.round(Number(penaltyChanged ? penaltyText : p.penaltyComputed) * 100)) / 100;

  const confirmApprove = () => {
    if (penaltyChanged && !/^\d+(\.\d{1,2})?$/.test(penaltyText ?? '')) return setError('Enter the penalty as an amount, e.g. 0 or 50.');
    if (penaltyChanged && penaltyReason.trim().length < 3) return setError('Give a reason for changing the penalty.');
    setError(null);
    Alert.alert('Approve payment?', `Confirm that ${formatInr(totalShown.toFixed(2))} was received from ${p.member.name}. This adds it to the society's cash.`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Approve',
        onPress: () =>
          void run(() =>
            approve.mutateAsync({
              key: keyRef.current,
              body: penaltyChanged ? { penaltyAmount: Number(penaltyText).toFixed(2), penaltyReason: penaltyReason.trim() } : {},
            }),
          ),
      },
    ]);
  };

  const busy = approve.isPending || reject.isPending || cancel.isPending || reverse.isPending || approveBatch.isPending;

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Payment') }} />
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>
          {p.member.name}
          <Badge label={PAYMENT_STATUS_LABEL[p.status].toUpperCase()} tone={TONE[p.status]} />
        </Text>
        <Row label="For month" value={p.collection ? formatMonth(p.collection.collectionMonth) : '—'} />
        <Row label="Contribution" value={<MoneyText amount={p.amount} />} />
        {Number(p.penaltyAmount) > 0 || p.penaltyAdjusted ? <Row label="Late penalty" value={<MoneyText amount={p.penaltyAmount} />} /> : null}
        {p.penaltyAdjusted ? <Row label="Penalty changed by admin" value={`was ₹${p.penaltyComputed}: ${p.penaltyReason ?? ''}`} /> : null}
        <Row label="Total" value={<MoneyText amount={p.totalAmount} style={{ fontWeight: '700' }} />} />
        <Row label="Mode" value={MODE_LABEL[p.paymentMode]} />
        <Row label="Payment date" value={formatDate(p.paymentDate)} />
        <Row label="Reference" value={p.transactionReference ?? '—'} />
        <Row label="Entered by" value={p.enteredBy === 'ADMIN' ? 'Admin (on behalf)' : p.enteredBy === 'MASTER' ? 'Master (on behalf)' : 'Member'} />
        {p.rejectionReason ? <Row label="Rejected because" value={p.rejectionReason} /> : null}
        {p.reversalReason ? <Row label="Reversed because" value={p.reversalReason} /> : null}
      </Card>

      {p.hasProof ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Payment screenshot</Text>
          <ProofImage paymentId={p.id} />
        </Card>
      ) : null}

      {receipt.data ? (
        <Button title={`View receipt ${receipt.data.receiptNumber}`} variant="secondary" onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: receipt.data!.id } })} />
      ) : null}

      <ErrorText>{error}</ErrorText>

      {isAdmin && p.status === 'PENDING_APPROVAL' && mode === 'none' ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.xs }}>Late penalty</Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>
            Calculated from the payment date: ₹{p.penaltyComputed}. Change it only if needed, for example 0 for a member who paid on time but forgot to
            report.
          </Text>
          <Input label="Penalty to charge (₹)" keyboardType="decimal-pad" value={penaltyShown} onChangeText={setPenaltyText} />
          {penaltyChanged ? <Input label="Reason for changing the penalty" value={penaltyReason} onChangeText={setPenaltyReason} /> : null}
        </Card>
      ) : null}

      {isAdmin && p.status === 'PENDING_APPROVAL' && mode === 'none' ? (
        <>
          <Button title="Approve" onPress={confirmApprove} loading={approve.isPending} disabled={busy} />
          <Text style={{ height: spacing.sm }} />
          <Button title="Reject" variant="danger" onPress={() => setMode('reject')} disabled={busy} />
        </>
      ) : null}

      {isAdmin && p.status === 'PENDING_APPROVAL' && mode === 'none' && batchPending.length > 1 ? (
        <Card style={{ marginTop: spacing.md }}>
          <Text style={{ fontWeight: '600', color: colors.text }}>Part of a batch</Text>
          <Text style={{ color: colors.muted, marginVertical: spacing.sm }}>
            {batchPending.length} payments ({formatInr(batchTotal.toFixed(2))}) were submitted together and are still waiting.
          </Text>
          <Button title={`Approve all ${batchPending.length} payments`} onPress={confirmApproveBatch} loading={approveBatch.isPending} disabled={busy} />
        </Card>
      ) : null}

      {isAdmin && p.status === 'CONFIRMED' && mode === 'none' ? (
        <Button title="Reverse this payment" variant="danger" onPress={() => setMode('reverse')} disabled={busy} />
      ) : null}

      {mode !== 'none' ? (
        <Card>
          <Input
            label={mode === 'reject' ? 'Reason for rejecting (shown to the member)' : 'Reason for reversing'}
            value={reason}
            onChangeText={setReason}
          />
          <Button
            title={mode === 'reject' ? 'Confirm rejection' : 'Confirm reversal'}
            variant="danger"
            disabled={reason.trim().length < 3}
            loading={reject.isPending || reverse.isPending}
            onPress={() =>
              void run(() =>
                (mode === 'reject' ? reject : reverse).mutateAsync({ reason: reason.trim(), key: keyRef.current }),
              )
            }
          />
          <Text style={{ height: spacing.sm }} />
          <Button title="Back" variant="secondary" onPress={() => setMode('none')} />
        </Card>
      ) : null}

      {p.submittedByMe && p.status === 'PENDING_APPROVAL' ? (
        <Button
          title="Cancel this submission"
          variant="secondary"
          loading={cancel.isPending}
          onPress={() => void run(() => cancel.mutateAsync({ key: keyRef.current }))}
        />
      ) : null}
    </ScrollView>
  );
}
