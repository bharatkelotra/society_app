import { PAYMENT_MODES, PaymentMode } from '@society/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { Button, Card, Chip, ErrorText, Input, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useForeclose, useForeclosureQuote } from '../../services/api/loan-payments';
import { formatMonth, MODE_LABEL } from '../../utils/collections';
import { todayYmd } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';
import { formatInr } from '../../utils/money';

/**
 * Admin: close a running loan early. The member pays the principal still owed, the interest of the months being settled and any
 * late penalty, all in cash/UPI recorded here; the loan then closes. A description is required (D-077).
 */
export default function ForecloseLoan() {
  const params = useLocalSearchParams<{ id: string; loanNumber: string; borrower: string }>();
  const router = useRouter();
  const [mode, setMode] = useState<PaymentMode>('CASH');
  const [paymentDate, setPaymentDate] = useState(todayYmd());
  const [reference, setReference] = useState('');
  const [description, setDescription] = useState('');
  const [penaltyText, setPenaltyText] = useState<string | null>(null);
  const [penaltyReason, setPenaltyReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const quote = useForeclosureQuote(params.id, paymentDate);
  const foreclose = useForeclose(params.id);
  const keyRef = useRef(newIdempotencyKey());
  const q = quote.data;
  const calculated = q?.penalty ?? '0.00';
  const penaltyValid = penaltyText === null || /^\d+(\.\d{1,2})?$/.test(penaltyText.trim());
  const penaltyChanged = penaltyText !== null && penaltyValid && penaltyText.trim() !== '' && Number(penaltyText).toFixed(2) !== calculated;
  const total = q ? (Number(q.total) - (penaltyChanged ? Number(calculated) - Number(penaltyText) : 0)).toFixed(2) : '0.00';

  const submit = async () => {
    setError(null);
    if (description.trim().length < 3) return setError('Write a short description for closing this loan early.');
    if (!penaltyValid) return setError('Enter the penalty as an amount, e.g. 0 or 50.');
    if (penaltyChanged && Number(penaltyText) > Number(calculated)) return setError('The penalty can only be reduced, not increased.');
    if (penaltyChanged && penaltyReason.trim().length < 3) return setError('Give a reason for reducing the penalty.');
    try {
      await foreclose.mutateAsync({
        key: keyRef.current,
        input: { paymentMode: mode, paymentDate, transactionReference: reference.trim() || undefined, description: description.trim(), ...(penaltyChanged ? { penaltyAmount: Number(penaltyText).toFixed(2), penaltyReason: penaltyReason.trim() } : {}) },
      });
      keyRef.current = newIdempotencyKey();
      Alert.alert('Loan closed', `${formatInr(total)} received and the loan is closed.`);
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  const confirm = () =>
    Alert.alert('Close this loan now?', `Receive ${formatInr(total)} from ${params.borrower} and close ${params.loanNumber}. This adds to the society's cash.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Close the loan', style: 'destructive', onPress: () => void submit() },
    ]);

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Close loan early') }} />
      <Card>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>{params.borrower}</Text>
        <Row label="Loan" value={params.loanNumber} />
      </Card>
      <Input label="Payment date (YYYY-MM-DD)" autoCapitalize="none" value={paymentDate} onChangeText={setPaymentDate} />
      {quote.isError ? <ErrorText>{(quote.error as Error).message}</ErrorText> : null}
      {quote.isLoading && !q ? (
        <Card>
          <ActivityIndicator color={colors.primary} />
        </Card>
      ) : null}
      {q ? (
        <Card>
          {q.months.map((m) => (
            <Row
              key={m.dueMonth}
              label={`${formatMonth(m.dueMonth)} interest${m.daysLate > 0 ? ` (${m.daysLate} days late)` : ''}`}
              value={formatInr(m.interest)}
            />
          ))}
          <Row label="Principal still owed" value={formatInr(q.outstandingPrincipal)} />
          <Row label="Interest" value={formatInr(q.interest)} />
          <Row label="Late penalty" value={Number(q.penalty) > 0 ? formatInr(q.penalty) : 'None'} />
          <Row label="Total to receive" value={<Text style={{ fontWeight: '700', color: colors.text }}>{formatInr(total)}</Text>} />
        </Card>
      ) : null}
      {q && Number(q.penalty) > 0 ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.xs }}>Penalty to charge</Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>Calculated: ₹{calculated}. You can reduce it, or enter 0 to waive it.</Text>
          <Input label="Penalty (₹)" keyboardType="decimal-pad" value={penaltyText ?? calculated} onChangeText={setPenaltyText} />
          {penaltyChanged ? <Input label="Reason for reducing the penalty" value={penaltyReason} onChangeText={setPenaltyReason} /> : null}
        </Card>
      ) : null}
      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>How was it paid?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.md }}>
        {PAYMENT_MODES.map((m) => (
          <Chip key={m} label={MODE_LABEL[m]} selected={mode === m} onPress={() => setMode(m)} />
        ))}
      </View>
      <Input label={mode === 'UPI' ? 'UPI transaction ID (optional)' : 'Reference (optional)'} autoCapitalize="characters" value={reference} onChangeText={setReference} />
      <Input label="Why is the loan being closed early?" value={description} onChangeText={setDescription} />
      <ErrorText>{error}</ErrorText>
      <Button title="Receive payment and close the loan" variant="danger" onPress={confirm} loading={foreclose.isPending} disabled={!q || description.trim().length < 3} />
      <Text style={{ color: colors.muted, marginTop: spacing.md, textAlign: 'center' }}>The money is received in full; there is no write-off.</Text>
    </ScrollView>
  );
}
