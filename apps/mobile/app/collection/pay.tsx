import { PAYMENT_MODES, PaymentMode } from '@society/shared';
import { t } from '../../i18n';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { colors, spacing } from '../../components/theme';
import { QuoteCard } from '../../components/QuoteCard';
import { Button, Card, Chip, ErrorText, Input, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useQuote, useSubmitPayment, useUploadProof } from '../../services/api/collections';
import { PickedImage, pickProofImage } from '../../services/platform';
import { useAuth } from '../../store/auth';
import { formatMonth, MODE_LABEL } from '../../utils/collections';
import { formatDate, todayYmd } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';

/**
 * Members submit a payment claim (with a screenshot for UPI / bank transfer) that the admin must approve.
 * An admin recording on behalf of a member confirms it immediately. The amount is always the month's amount.
 */
export default function PayDue() {
  const params = useLocalSearchParams<{ collectionId: string; memberName: string; month: string; amount: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;

  const [mode, setMode] = useState<PaymentMode>(isAdmin ? 'CASH' : 'UPI');
  const [paymentDate, setPaymentDate] = useState(todayYmd());
  const [reference, setReference] = useState('');
  // Admin only: charge a different penalty than the calculated one (needs a reason).
  const [penaltyText, setPenaltyText] = useState<string | null>(null);
  const [penaltyReason, setPenaltyReason] = useState('');
  const [image, setImage] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newIdempotencyKey()); // one key per attempt: a retry after a network error cannot double-submit

  const upload = useUploadProof();
  const submit = useSubmitPayment();
  const quote = useQuote([params.collectionId], paymentDate);
  const quoteError = quote.isError ? (quote.error as Error).message : null;
  const calculated = quote.data?.totalPenalty ?? '0.00';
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
          collectionId: params.collectionId,
          paymentMode: mode,
          paymentDate,
          transactionReference: reference.trim() || undefined,
          proofKey,
          ...(penaltyChanged ? { penaltyAmount: Number(penaltyText).toFixed(2), penaltyReason: penaltyReason.trim() } : {}),
        },
      });
      keyRef.current = newIdempotencyKey();
      router.replace({ pathname: '/payment/[id]', params: { id: result.id } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t(isAdmin ? 'Record payment' : 'Submit payment') }} />
      <Card>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>{params.memberName}</Text>
        <Row label="Month" value={params.month ? formatMonth(params.month) : ''} />
        <Row label="Last date to pay" value={quote.data?.items[0] ? formatDate(quote.data.items[0].dueDate) : ''} />
      </Card>
      <QuoteCard quote={quote.data} loading={quote.isLoading} error={quoteError} />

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
          setPenaltyText(null); // a new date means a new calculation
        }}
      />
      {isAdmin ? (
        <Card>
          <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.xs }}>Penalty to charge</Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>
            Calculated: ₹{calculated}. Change it only if needed, for example 0 when the member paid on time but forgot to report.
          </Text>
          <Input label="Penalty (₹)" keyboardType="decimal-pad" value={penaltyText ?? calculated} onChangeText={setPenaltyText} />
          {penaltyChanged ? <Input label="Reason for changing the penalty" value={penaltyReason} onChangeText={setPenaltyReason} /> : null}
        </Card>
      ) : null}
      <Input
        label={mode === 'UPI' ? 'UPI transaction ID (optional)' : 'Reference (optional)'}
        autoCapitalize="characters"
        value={reference}
        onChangeText={setReference}
      />

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>
        Payment screenshot (optional)
      </Text>
      {image ? (
        <Image source={{ uri: image.uri }} style={{ height: 220, borderRadius: 10, marginBottom: spacing.sm, backgroundColor: colors.border }} resizeMode="contain" />
      ) : null}
      <Button title={image ? 'Choose a different screenshot' : 'Choose screenshot'} variant="secondary" onPress={() => void choose()} />
      <View style={{ height: spacing.lg }} />

      <ErrorText>{error}</ErrorText>
      <Button
        title={isAdmin ? 'Record as paid' : 'Submit for approval'}
        onPress={() => void onSubmit()}
        loading={busy}
      />
      <Text style={{ color: colors.muted, marginTop: spacing.md, textAlign: 'center' }}>
        {isAdmin ? 'Recorded payments are confirmed immediately.' : 'The admin will check your payment and approve it. You will see the status here.'}
      </Text>
    </ScrollView>
  );
}
