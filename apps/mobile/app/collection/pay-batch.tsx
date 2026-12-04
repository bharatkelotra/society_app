import { PAYMENT_MODES, PaymentMode } from '@society/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Image, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { QuoteCard } from '../../components/QuoteCard';
import { Button, Card, Chip, ErrorText, Input, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useQuote, useSubmitBatch, useUploadProof } from '../../services/api/collections';
import { PickedImage, pickProofImage } from '../../services/platform';
import { useAuth } from '../../store/auth';
import { formatMonth, MODE_LABEL } from '../../utils/collections';
import { formatInr } from '../../utils/money';
import { todayYmd } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';

/**
 * One payment claim for several dues at once (a master paying for their members). The admin reviews it; the master cannot
 * approve anything. The amounts are fixed by the server from each month's due.
 */
export default function PayBatch() {
  const params = useLocalSearchParams<{ ids: string; count: string; total: string; month: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const ids = (params.ids ?? '').split(',').filter(Boolean);

  const [mode, setMode] = useState<PaymentMode>(isAdmin ? 'CASH' : 'UPI');
  const [paymentDate, setPaymentDate] = useState(todayYmd());
  const [reference, setReference] = useState('');
  const [image, setImage] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newIdempotencyKey());

  const upload = useUploadProof();
  const submit = useSubmitBatch();
  const quote = useQuote(ids, paymentDate);
  const quoteError = quote.isError ? (quote.error as Error).message : null;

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
    setBusy(true);
    try {
      const proofKey = image ? (await upload.mutateAsync(image)).proofKey : undefined;
      const result = await submit.mutateAsync({
        key: keyRef.current,
        input: { collectionIds: ids, paymentMode: mode, paymentDate, transactionReference: reference.trim() || undefined, proofKey },
      });
      keyRef.current = newIdempotencyKey();
      Alert.alert(
        isAdmin ? 'Payments recorded' : 'Submitted for approval',
        `${result.count} ${result.count === 1 ? 'payment' : 'payments'} · ${formatInr(result.totalAmount)}${Number(result.totalPenalty) > 0 ? ` (incl. ${formatInr(result.totalPenalty)} penalty)` : ''}`,
      );
      router.dismissAll();
    } catch (e) {
      if (e instanceof ApiError) {
        const names = e.details?.map((d) => d.field).filter(Boolean).join(', ');
        setError(names ? `${e.message}: ${names}` : e.message);
      } else setError('Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t(isAdmin ? 'Record payments' : 'Submit payments') }} />
      <Card>
        <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text }}>
          {ids.length} {ids.length === 1 ? 'due' : 'dues'} selected
        </Text>
        <Row label="Month" value={params.month ? formatMonth(params.month) : ''} />
        <Row label="Late penalty" value={`${quote.data ? formatInr(quote.data.penaltyPerDay) : '₹10.00'} per member per day after the last date`} />
      </Card>
      <QuoteCard quote={quote.data} loading={quote.isLoading} error={quoteError} />

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>How was it paid?</Text>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.md }}>
        {PAYMENT_MODES.map((m) => (
          <Chip key={m} label={MODE_LABEL[m]} selected={mode === m} onPress={() => setMode(m)} />
        ))}
      </View>

      <Input label="Payment date (YYYY-MM-DD)" autoCapitalize="none" value={paymentDate} onChangeText={setPaymentDate} />
      <Input label="Reference / UPI transaction ID (optional)" autoCapitalize="characters" value={reference} onChangeText={setReference} />

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Payment screenshot (optional)</Text>
      {image ? (
        <Image source={{ uri: image.uri }} style={{ height: 220, borderRadius: 10, marginBottom: spacing.sm, backgroundColor: colors.border }} resizeMode="contain" />
      ) : null}
      <Button title={image ? 'Choose a different screenshot' : 'Choose screenshot'} variant="secondary" onPress={() => void choose()} />
      <View style={{ height: spacing.lg }} />

      <ErrorText>{error}</ErrorText>
      <Button title={isAdmin ? 'Record as paid' : 'Submit for approval'} onPress={() => void onSubmit()} loading={busy} />
      <Text style={{ color: colors.muted, marginTop: spacing.md, textAlign: 'center' }}>
        {isAdmin
          ? 'Recorded payments are confirmed immediately.'
          : 'One payment is created for each selected due. The admin will check and approve them.'}
      </Text>
    </ScrollView>
  );
}
