import { createLoanSchema, MemberDto } from '@society/shared';
import { t } from '../../i18n';
import { Stack, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { MemberPicker } from '../../components/MemberPicker';
import { colors, spacing } from '../../components/theme';
import { Button, Card, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useCreateLoan, useLoanSettings } from '../../services/api/loans';
import { newIdempotencyKey } from '../../utils/id';
import { formatInr } from '../../utils/money';

type Party = { id: string; name: string };

/** Admin: request a loan for a member. Approval and disbursement are separate steps on the loan screen. */
export default function NewLoan() {
  const router = useRouter();
  const create = useCreateLoan();
  const settings = useLoanSettings();
  const keyRef = useRef(newIdempotencyKey());
  const [picking, setPicking] = useState<'borrower' | 'master' | null>(null);
  const [borrower, setBorrower] = useState<(Party & { master: Party | null; isMaster: boolean }) | null>(null);
  const [master, setMaster] = useState<Party | null>(null); // only when the Admin overrides the borrower's own master
  const [accounts, setAccounts] = useState('1');
  const [principal, setPrincipal] = useState('');
  const [emi, setEmi] = useState('');
  const [rate, setRate] = useState<string | null>(null); // null = the society default
  const [firstDue, setFirstDue] = useState('');
  const [notes, setNotes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const defaultRate = settings.data?.interestRateMonthly ?? '1.00';
  const maxLoan = settings.data?.maxPerAccount && /^\d+$/.test(accounts) ? (Number(settings.data.maxPerAccount) * Number(accounts)).toFixed(2) : null;
  // A master borrower is their own responsible master unless the Admin picks another one (D-063).
  const effectiveMaster = master ?? borrower?.master ?? (borrower?.isMaster ? { id: borrower.id, name: borrower.name } : null);

  if (picking) {
    return (
      <>
        <Stack.Screen options={{ title: t(picking === 'borrower' ? 'Choose borrower' : 'Choose master') }} />
        <MemberPicker
          onPick={(m: MemberDto) => {
            if (picking === 'borrower') {
              setBorrower({ id: m.id, name: m.name, master: m.master ? { id: m.master.id, name: m.master.name } : null, isMaster: m.isMaster });
              setMaster(null);
            } else setMaster({ id: m.id, name: m.name });
            setPicking(null);
          }}
        />
      </>
    );
  }

  const onSubmit = async () => {
    setError(null);
    if (!borrower) return setError('Choose who the loan is for.');
    if (!effectiveMaster) return setError('This member has no master. Choose the responsible master.');
    const parsed = createLoanSchema.safeParse({
      beneficiaryMemberId: borrower.id,
      responsibleMasterMemberId: effectiveMaster.id,
      accountCount: /^\d+$/.test(accounts.trim()) ? Number(accounts.trim()) : 0,
      principalAmount: principal.trim(),
      emiAmount: emi.trim(),
      interestRateMonthly: rate === null || rate.trim() === '' ? undefined : rate.trim(),
      firstDueDate: firstDue.trim() || undefined,
      notes: notes.trim() || undefined,
    });
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      const field = String(issue.path[0] ?? '');
      const label: Record<string, string> = {
        accountCount: 'Number of accounts',
        principalAmount: 'Loan amount',
        emiAmount: 'Monthly principal',
        interestRateMonthly: 'Interest',
        firstDueDate: 'First due date',
      };
      return setError(`${label[field] ?? 'Check the form'}: ${issue.message}`);
    }
    setBusy(true);
    try {
      const loan = await create.mutateAsync({ input: parsed.data, key: keyRef.current });
      keyRef.current = newIdempotencyKey();
      router.replace({ pathname: '/loan/[id]', params: { id: loan.id } });
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('New loan') }} />
      <Button title={borrower ? `Borrower: ${borrower.name} (change)` : 'Choose borrower'} variant="secondary" onPress={() => setPicking('borrower')} />
      <View style={{ height: spacing.md }} />
      {borrower ? (
        <>
          <Button
            title={effectiveMaster ? `Responsible master: ${effectiveMaster.name} (change)` : 'Choose responsible master'}
            variant="secondary"
            onPress={() => setPicking('master')}
          />
          <View style={{ height: spacing.md }} />
        </>
      ) : null}

      <Input label="Number of accounts the loan is taken on" keyboardType="number-pad" value={accounts} onChangeText={setAccounts} />
      {maxLoan ? <Text style={{ color: colors.muted, marginBottom: spacing.md }}>Most you can lend on {accounts} account(s): {formatInr(maxLoan)} (₹{settings.data?.maxPerAccount} each)</Text> : null}
      <Input label="Loan amount (₹)" keyboardType="decimal-pad" value={principal} onChangeText={setPrincipal} />
      <Input label="Minimum principal to repay each month (₹)" keyboardType="decimal-pad" value={emi} onChangeText={setEmi} />
      <Input
        label="Interest per month on the remaining principal (%)"
        keyboardType="decimal-pad"
        value={rate ?? defaultRate}
        onChangeText={setRate}
      />
      <Input label="First due date (optional, YYYY-MM-DD)" autoCapitalize="none" value={firstDue} onChangeText={setFirstDue} />
      <Input label="Notes (optional)" value={notes} onChangeText={setNotes} />

      <Card>
        <Text style={{ color: colors.muted }}>
          Every month the member pays that month's interest plus at least the minimum principal, and may pay more principal to cut the interest. If the first
          due date is left empty it is the 10th of the month after the money is paid out.
        </Text>
      </Card>
      <ErrorText>{error}</ErrorText>
      <Button title="Create loan request" onPress={() => void onSubmit()} loading={busy} />
    </ScrollView>
  );
}
