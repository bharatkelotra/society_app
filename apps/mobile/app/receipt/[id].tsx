import { Stack, useLocalSearchParams } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, Share, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import ViewShot, { ViewShotRef } from 'react-native-view-shot';
import { colors, spacing } from '../../components/theme';
import { Button, ErrorText } from '../../components/ui';
import { useReceipt } from '../../services/api/receipts';
import { MODE_LABEL } from '../../utils/collections';
import { formatDate } from '../../utils/dates';
import { formatInr } from '../../utils/money';

/** A receipt drawn from the saved data (D-091/D-092); shared as a picture plus a text summary. */
export default function ReceiptScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const query = useReceipt(id);
  const shot = useRef<ViewShotRef>(null);
  const [busy, setBusy] = useState(false);
  const r = query.data;
  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  if (!r) return <ErrorText>{(query.error as Error | null)?.message ?? 'Receipt not found'}</ErrorText>;
  const void_ = r.status === 'VOID';

  const modeText = t(MODE_LABEL[r.paymentMode as keyof typeof MODE_LABEL] ?? r.paymentMode);
  const text = [
    r.societyName,
    `${t('Receipt')} ${r.receiptNumber}${void_ ? ` (${t('VOID')})` : ''}`,
    `${r.member.name} (${r.member.memberCode})`,
    t(r.title),
    ...r.lines.map((l) => `${t(l.label)}: ${formatInr(l.amount)}`),
    `${t('Total')}: ${formatInr(r.totalAmount)}`,
    `${t('Paid on')} ${formatDate(r.paymentDate)} - ${modeText}`,
  ].join('\n');

  const share = async () => {
    setBusy(true);
    try {
      const uri = await shot.current?.capture?.();
      if (uri && (await Sharing.isAvailableAsync())) await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: `Receipt ${r.receiptNumber}` });
      else await Share.share({ message: text });
    } catch {
      try {
        await Share.share({ message: text });
      } catch (e) {
        Alert.alert('Could not share', (e as Error).message);
      }
    } finally {
      setBusy(false);
    }
  };

  const Line = ({ label, value, bold }: { label: string; value: string; bold?: boolean }) => (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 4 }}>
      <Text style={{ color: bold ? colors.text : colors.muted, fontWeight: bold ? '700' : '400' }}>{label}</Text>
      <Text style={{ color: colors.text, fontWeight: bold ? '700' : '500', flexShrink: 1, textAlign: 'right', paddingLeft: spacing.md }}>{value}</Text>
    </View>
  );

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }}>
      <Stack.Screen options={{ title: t('Receipt') }} />
      <ViewShot ref={shot} options={{ format: 'png', quality: 1 }}>
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 12, padding: spacing.lg, borderWidth: 1, borderColor: colors.border }}>
          <Text style={{ textAlign: 'center', fontSize: 16, fontWeight: '700', color: colors.text, marginBottom: 2 }}>{r.societyName}</Text>
          <Text style={{ textAlign: 'center', color: colors.muted, letterSpacing: 2 }}>PAYMENT RECEIPT</Text>
          <Text style={{ textAlign: 'center', fontSize: 22, fontWeight: '800', color: void_ ? colors.danger : colors.text, marginTop: 4 }}>{r.receiptNumber}</Text>
          {void_ ? (
            <View style={{ alignSelf: 'center', borderWidth: 2, borderColor: colors.danger, borderRadius: 6, paddingHorizontal: 12, paddingVertical: 2, marginVertical: spacing.sm }}>
              <Text style={{ color: colors.danger, fontWeight: '800', fontSize: 18 }}>VOID</Text>
            </View>
          ) : null}
          <View style={{ height: spacing.md }} />
          <Line label="Received from" value={`${r.member.name} (${r.member.memberCode})`} />
          <Line label="For" value={r.title} />
          <Line label="Date" value={formatDate(r.paymentDate)} />
          <Line label="Mode" value={MODE_LABEL[r.paymentMode as keyof typeof MODE_LABEL] ?? r.paymentMode} />
          {r.transactionReference ? <Line label="Reference" value={r.transactionReference} /> : null}
          <View style={{ height: 1, backgroundColor: colors.border, marginVertical: spacing.sm }} />
          {r.lines.map((l, i) => (
            <Line key={i} label={l.label} value={formatInr(l.amount)} />
          ))}
          <View style={{ height: 1, backgroundColor: colors.border, marginVertical: spacing.sm }} />
          <Line label="Total received" value={formatInr(r.totalAmount)} bold />
          <Text style={{ color: colors.muted, marginTop: spacing.md, fontSize: 12 }}>Received by {r.receivedBy}</Text>
          {void_ ? <Text style={{ color: colors.danger, marginTop: spacing.xs, fontSize: 12 }}>Cancelled: {r.voidReason}</Text> : null}
        </View>
      </ViewShot>
      <View style={{ height: spacing.lg }} />
      <Button title="Share receipt" loading={busy} onPress={() => void share()} />
    </ScrollView>
  );
}
