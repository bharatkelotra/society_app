import { restructureLoanSchema, MemberDto } from '@society/shared';
import { t } from '../../i18n';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { MemberPicker } from '../../components/MemberPicker';
import { colors, spacing } from '../../components/theme';
import { Button, Card, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useLoan, useRestructureLoan } from '../../services/api/loans';
import { newIdempotencyKey } from '../../utils/id';

/** Admin: change the terms of an approved or running loan. Only the fields that differ are sent; a reason is mandatory. */
export default function RestructureLoan() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const query = useLoan(id);
  const restructure = useRestructureLoan(id);
  const keyRef = useRef(newIdempotencyKey());
  const [principal, setPrincipal] = useState<string | null>(null);
  const [accounts, setAccounts] = useState<string | null>(null);
  const [emi, setEmi] = useState<string | null>(null);
  const [rate, setRate] = useState<string | null>(null);
  const [firstDue, setFirstDue] = useState<string | null>(null);
  const [master, setMaster] = useState<{ id: string; name: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (query.isLoading || !query.data) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  const l = query.data;

  if (picking) {
    return (
      <>
        <Stack.Screen options={{ title: t('Choose master') }} />
        <MemberPicker
          onPick={(m: MemberDto) => {
            setMaster(m.id === l.responsibleMaster.id ? null : { id: m.id, name: m.name });
            setPicking(false);
          }}
        />
      </>
    );
  }

  const same = (v: string | null, current: string) => v === null || v.trim() === '' || Number(v) === Number(current);

  const onSubmit = async () => {
    setError(null);
    const input = {
      principalAmount: same(principal, l.principalAmount) ? undefined : principal!.trim(),
      accountCount: accounts === null || accounts.trim() === '' || Number(accounts) === l.accountCount ? undefined : /^\d+$/.test(accounts.trim()) ? Number(accounts.trim()) : 0,
      emiAmount: same(emi, l.emiAmount) ? undefined : emi!.trim(),
      interestRateMonthly: same(rate, l.interestRateMonthly) ? undefined : rate!.trim(),
      firstDueDate: firstDue === null || firstDue.trim() === '' || firstDue.trim() === l.firstDueDate ? undefined : firstDue.trim(),
      responsibleMasterMemberId: master?.id,
      reason: reason.trim(),
    };
    const parsed = restructureLoanSchema.safeParse(input);
    if (!parsed.success) {
      const m = parsed.error.issues[0].message;
      return setError(m === 'Change at least one term' ? 'Change at least one term.' : m);
    }
    setBusy(true);
    try {
      await restructure.mutateAsync({ input: parsed.data, key: keyRef.current });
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
      <Stack.Screen options={{ title: t(`Restructure ${l.loanNumber}`) }} />
      <Card>
        <Text style={{ color: colors.muted }}>
          Change only what is needed. Payments already made are never changed; the new terms apply to dues that are not paid yet. Every change is recorded
          with your reason.
        </Text>
      </Card>
      {l.status === 'APPROVED' ? (
        <Input label="Loan amount (₹)" keyboardType="decimal-pad" value={principal ?? l.principalAmount} onChangeText={setPrincipal} />
      ) : null}
      <Input label="Number of accounts" keyboardType="number-pad" value={accounts ?? String(l.accountCount)} onChangeText={setAccounts} />
      <Input label="Minimum principal to repay each month (₹)" keyboardType="decimal-pad" value={emi ?? l.emiAmount} onChangeText={setEmi} />
      <Input label="Interest per month (%)" keyboardType="decimal-pad" value={rate ?? l.interestRateMonthly} onChangeText={setRate} />
      <Input
        label="First due date (YYYY-MM-DD)"
        autoCapitalize="none"
        value={firstDue ?? l.firstDueDate ?? ''}
        onChangeText={setFirstDue}
      />
      <Button
        title={`Responsible master: ${(master ?? l.responsibleMaster).name} (change)`}
        variant="secondary"
        onPress={() => setPicking(true)}
      />
      <View style={{ height: spacing.md }} />
      <Input label="Reason for the change" value={reason} onChangeText={setReason} multiline />
      <ErrorText>{error}</ErrorText>
      <Button title="Save new terms" onPress={() => void onSubmit()} loading={busy} disabled={reason.trim().length < 3} />
    </ScrollView>
  );
}
