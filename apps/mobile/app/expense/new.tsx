import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, Image, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { Button, Chip, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useUploadProof } from '../../services/api/collections';
import { useCreateExpense, useExpenseCategories } from '../../services/api/ledger';
import { PickedImage, pickProofImage } from '../../services/platform';
import { todayYmd } from '../../utils/dates';
import { formatInr } from '../../utils/money';
import { newIdempotencyKey } from '../../utils/id';

/** Admin: record an expense. It leaves the cash at once; a mistake is fixed by reversing it. */
export default function NewExpense() {
  const router = useRouter();
  const cats = useExpenseCategories();
  const create = useCreateExpense();
  const upload = useUploadProof();
  const [categoryId, setCategoryId] = useState<string | null>(null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(todayYmd());
  const [payee, setPayee] = useState('');
  const [description, setDescription] = useState('');
  const [image, setImage] = useState<PickedImage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const keyRef = useRef(newIdempotencyKey());
  const active = (cats.data ?? []).filter((c) => c.active);

  const choose = async () => {
    try {
      const picked = await pickProofImage();
      if (picked) setImage(picked);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const valid = !!categoryId && /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0 && description.trim().length >= 3;
  const save = async () => {
    setError(null);
    setBusy(true);
    try {
      const proofKey = image ? (await upload.mutateAsync(image)).proofKey : undefined;
      await create.mutateAsync({
        key: keyRef.current,
        input: { categoryId: categoryId!, amount: Number(amount).toFixed(2), expenseDate: date, payee: payee.trim() || undefined, description: description.trim(), proofKey },
      });
      keyRef.current = newIdempotencyKey();
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Add expense') }} />
      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Category</Text>
      {cats.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginBottom: spacing.sm }}>
        {active.map((c) => (
          <Chip key={c.id} label={c.name} selected={categoryId === c.id} onPress={() => setCategoryId(c.id)} />
        ))}
      </View>
      {cats.data && active.length === 0 ? (
        <>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>There are no categories yet.</Text>
          <Button title="Add a category" variant="secondary" onPress={() => router.push('/expense-categories')} />
          <Text style={{ height: spacing.md }} />
        </>
      ) : null}
      <Input label="Amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
      <Input label="Date (YYYY-MM-DD)" autoCapitalize="none" value={date} onChangeText={setDate} />
      <Input label="Paid to (optional)" value={payee} onChangeText={setPayee} />
      <Input label="What was it for?" value={description} onChangeText={setDescription} />
      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Bill photo (optional)</Text>
      {image ? <Image source={{ uri: image.uri }} style={{ height: 200, borderRadius: 10, marginBottom: spacing.sm, backgroundColor: colors.border }} resizeMode="contain" /> : null}
      <Button title={image ? 'Choose a different photo' : 'Choose photo'} variant="secondary" onPress={() => void choose()} />
      <View style={{ height: spacing.lg }} />
      <ErrorText>{error}</ErrorText>
      <Button
        title="Save expense"
        loading={busy}
        disabled={!valid}
        onPress={() => Alert.alert('Save this expense?', `${formatInr(Number(amount || 0).toFixed(2))} will leave the society's cash now.`, [{ text: 'Cancel', style: 'cancel' }, { text: 'Save', onPress: () => void save() }])}
      />
    </ScrollView>
  );
}
