import { Stack, useRouter } from 'expo-router';
import { t } from '../../i18n';
import { useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { colors, spacing } from '../../components/theme';
import { Button, Chip, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useAddOtherEntry } from '../../services/api/ledger';
import { todayYmd } from '../../utils/dates';
import { newIdempotencyKey } from '../../utils/id';

type Kind = 'other-income' | 'other-payment' | 'adjustments';
const KINDS: { key: Kind; label: string; hint: string }[] = [
  { key: 'other-income', label: 'Other income', hint: 'Money received that is not a contribution or loan payment, e.g. hall rent.' },
  { key: 'other-payment', label: 'Other payment', hint: 'Money paid out that is not an expense or loan, e.g. a donation.' },
  { key: 'adjustments', label: 'Adjustment', hint: 'A correction to the books. Choose whether cash goes up or down.' },
];

/** Admin: manual ledger entry. A description is required; money going out needs enough cash. */
export default function NewLedgerEntry() {
  const router = useRouter();
  const add = useAddOtherEntry();
  const [kind, setKind] = useState<Kind>('other-income');
  const [direction, setDirection] = useState<'IN' | 'OUT'>('IN');
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [description, setDescription] = useState('');
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newIdempotencyKey());
  const valid = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0 && description.trim().length >= 3;

  const save = async () => {
    setError(null);
    try {
      const base = { amount: Number(amount).toFixed(2), date, description: description.trim() };
      await add.mutateAsync({ kind, key: keyRef.current, input: kind === 'adjustments' ? { ...base, direction } : base });
      keyRef.current = newIdempotencyKey();
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Add entry') }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {KINDS.map((k) => (
          <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
        ))}
      </View>
      <Text style={{ color: colors.muted, marginVertical: spacing.sm }}>{KINDS.find((k) => k.key === kind)!.hint}</Text>
      {kind === 'adjustments' ? (
        <View style={{ flexDirection: 'row', marginBottom: spacing.sm }}>
          <Chip label="Cash goes up" selected={direction === 'IN'} onPress={() => setDirection('IN')} />
          <Chip label="Cash goes down" selected={direction === 'OUT'} onPress={() => setDirection('OUT')} />
        </View>
      ) : null}
      <Input label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <Input label="Date (YYYY-MM-DD)" autoCapitalize="none" value={date} onChangeText={setDate} />
      <Input label="Description" value={description} onChangeText={setDescription} />
      <ErrorText>{error}</ErrorText>
      <Button title="Save entry" loading={add.isPending} disabled={!valid} onPress={() => void save()} />
    </ScrollView>
  );
}
