import { PAYMENT_MODES, PaymentMode } from '@society/shared';
import { t } from '../../i18n';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { colors, spacing } from '../../components/theme';
import { Button, Card, Chip, ErrorText, Input, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useUploadProof } from '../../services/api/collections';
import { useLoanQuote, useSubmitLoanPayment } from '../../services/api/loan-payments';
import { PickedImage, pickProofImage } from '../../services/platform';
import { useAuth } from '../../store/auth';
import { formatMonth, MODE_LABEL } from '../../utils/collections';
import { formatDate, todayYmd } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';
import { formatInr } from '../../utils/money';

/**
 * Pay one monthly loan due: the month's interest plus at least the minimum principal (more principal is allowed and lowers
 * later interest). A member or master submits for approval; an Admin records it as paid at once. All amounts come from the server.
 */
export default function PayLoanDue() {
  const params = useLocalSearchParams<{ dueId: string; loanNumber: string; month: string; borrower: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;

  const [mode, setMode] = useState<PaymentMode>(isAdmin ? 'CASH' : 'UPI');
  const [paymentDate, setPaymentDate] = useState(todayYmd());
  const [principalText, setPrincipalText] = useState<string | null>(null); // null = the minimum
  const [reference, setReference] = useState('');
  const [penaltyText, setPenaltyText] = useState<string | null>(null);
  const [penaltyReason, setPenaltyReason] = useState('');
  const [image, setImage] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newIdempotencyKey());

  const principalValid = principalText === null || /^\d+(\.\d{1,2})?$/.test(principalText.trim());
  const quote = useLoanQuote(params.dueId, paymentDate, principalText !== null && principalValid && principalText.trim() !== '' ? Number(principalText).toFixed(2) : undefined);
  const upload = useUploadProof();
  const submit = useSubmitLoanPayment();
  const q = quote.data;
  const calculated = q?.penalty ?? '0.00';
  const penaltyChanged = isAdmin && penaltyText !== null && penaltyText.trim() !== '' && Number(penaltyText).toFixed(2) !== calculated;

  const choose = async () => {
    setError(null);
    try {
      const picked = await pickProofImage();
      if (picked) setImage(picked);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const onSubmit = async () => {
    setError(null);
    if (!principalValid) return setError('Enter the principal as an amount, e.g. 5000.');
    if (penaltyChanged) {
      if (!/^\d+(\.\d{1,2})?$/.test(penaltyText ?? '')) return setError('Enter the penalty as an amount, e.g. 0 or 50.');
      if (penaltyReason.trim().length < 3) return setError('Give a reason for changing the penalty.');
    }
    setBusy(true);
    try {
      const proofKey = image ? (await upload.mutateAsync(image)).proofKey : undefined;
      const result = await submit.mutateAsync({
        key: keyRef.current,
        input: {
          dueId: params.dueId,
          principalAmount: principalText && principalText.trim() !== '' ? Number(principalText).toFixed(2) : undefined,
          paymentMode: mode,
          paymentDate,
          transactionReference: reference.trim() || undefined,
          proofKey,
          ...(penaltyChanged ? { penaltyAmount: Number(penaltyText).toFixed(2), penaltyReason: penaltyReason.trim() } : {}),
        },
      });
      keyRef.current = newIdempotencyKey();
      router.replace({ pathname: '/loan-payment/[id]', params: { id: result.id } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t(isAdmin ? 'Record loan payment' : 'Pay loan') }} />
      <Card>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>{params.borrower}</Text>
        <Row label="Loan" value={params.loanNumber} />
        <Row label="Month" value={params.month ? formatMonth(params.month) : ''} />
      </Card>

      <Input
        label={`Principal to repay (₹)${q ? ` — at least ${q.minimumPrincipal}` : ''}`}
        keyboardType="decimal-pad"
        value={principalText ?? q?.minimumPrincipal ?? ''}
        onChangeText={(v) => {
          setPrincipalText(v);
          setPenaltyText(null);
        }}
      />

      {quote.isError ? <ErrorText>{(quote.error as Error).message}</ErrorText> : null}
      {quote.isLoading && !q ? (
        <Card>
          <ActivityIndicator color={colors.primary} />
        </Card>
      ) : null}
      {q ? (
        <Card>
          <Row label="Interest for the month" value={formatInr(q.interest)} />
          <Row label="Principal" value={formatInr(q.principal)} />
          {Number(q.penalty) > 0 ? (
            <Row label={`Late penalty (${q.daysLate} ${q.daysLate === 1 ? 'day' : 'days'} × ${q.accountCount} accounts × ₹${q.penaltyPerAccountPerDay})`} value={formatInr(q.penalty)} />
          ) : (
            <Row label="Late penalty" value="None (paid on time)" />
          )}
          <Row label="Total to pay" value={<Text style={{ fontWeight: '700', color: colors.text }}>{formatInr(q.total)}</Text>} />
          <Text style={{ color: colors.muted, marginTop: spacing.xs }}>
            Principal still owed after this: {formatInr(q.principalAfter)}
            {q.closesLoan ? ' — this closes the loan.' : ''}
          </Text>
        </Card>
      ) : null}

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>How was it paid?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.md }}>
        {PAYMENT_MODES.map((m) => (
          <Chip key={m} label={MODE_LABEL[m]} selected={mode === m} onPress={() => setMode(m)} />
        ))}
      </View>
      <Input
        label="Payment date (YYYY-MM-DD)"
        autoCapitalize="none"
        value={paymentDate}
        onChangeText={(v) => {
          setPaymentDate(v);
          setPenaltyText(null);
        }}
      />
      {isAdmin ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.xs }}>Penalty to charge</Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>
            Calculated: ₹{calculated}. Change it only if needed, for example 0 when the payment was made on time but not reported.
          </Text>
          <Input label="Penalty (₹)" keyboardType="decimal-pad" value={penaltyText ?? calculated} onChangeText={setPenaltyText} />
          {penaltyChanged ? <Input label="Reason for changing the penalty" value={penaltyReason} onChangeText={setPenaltyReason} /> : null}
        </Card>
      ) : null}
      <Input label={mode === 'UPI' ? 'UPI transaction ID (optional)' : 'Reference (optional)'} autoCapitalize="characters" value={reference} onChangeText={setReference} />

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Payment screenshot (optional)</Text>
      {image ? (
        <Image source={{ uri: image.uri }} style={{ height: 220, borderRadius: 10, marginBottom: spacing.sm, backgroundColor: colors.border }} resizeMode="contain" />
      ) : null}
      <Button title={image ? 'Choose a different screenshot' : 'Choose screenshot'} variant="secondary" onPress={() => void choose()} />
      <View style={{ height: spacing.lg }} />
      <ErrorText>{error}</ErrorText>
      <Button title={isAdmin ? 'Record as paid' : 'Submit for approval'} onPress={() => void onSubmit()} loading={busy} disabled={!q} />
      <Text style={{ color: colors.muted, marginTop: spacing.md, textAlign: 'center' }}>
        {isAdmin ? 'Recorded payments are confirmed immediately.' : 'The admin will check your payment and approve it.'}
      </Text>
    </ScrollView>
  );
}
