import { Stack } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView } from 'react-native';
import { Text } from '../components/AppText';
import { Alert, t } from '../i18n';
import { colors, spacing } from '../components/theme';
import { Button, Card, ErrorText, Input, MoneyText, Row } from '../components/ui';
import { ApiError } from '../services/api/client';
import { useCollectionSettings, useSetContributionRate, useSetDueDay, useSetPenalty } from '../services/api/collections';
import { useSetLoanPenalty } from '../services/api/loan-payments';
import { useLoanSettings, useSetLoanInterest, useSetLoanLimit } from '../services/api/loans';
import { useOpeningBalance, useSetOpeningBalance } from '../services/api/opening-balance';
import { addMonths, formatMonth } from '../utils/collections';
import { formatInr } from '../utils/money';
import { todayYmd } from '../utils/dates';

/** Admin: monthly contribution amount (effective from a future month) and the due day. */
export default function Settings() {
  const query = useCollectionSettings();
  const setRate = useSetContributionRate();
  const setDueDay = useSetDueDay();
  const setPenalty = useSetPenalty();
  const [penalty, setPenaltyText] = useState('');
  const loanSettings = useLoanSettings();
  const setLoanInterest = useSetLoanInterest();
  const [loanRate, setLoanRate] = useState('');
  const setLoanLimit = useSetLoanLimit();
  const setLoanPenalty = useSetLoanPenalty();
  const [loanPenalty, setLoanPenaltyText] = useState('');
  const [loanLimit, setLoanLimitText] = useState('');
  const opening = useOpeningBalance();
  const setOpening = useSetOpeningBalance();
  const [openingAmount, setOpeningAmount] = useState('');
  const [openingDate, setOpeningDate] = useState('');
  const [openingReason, setOpeningReason] = useState('');
  const nextMonth = addMonths(`${todayYmd().slice(0, 7)}-01`, 1);
  const [amount, setAmount] = useState('');
  const [from, setFrom] = useState(nextMonth.slice(0, 7));
  const [day, setDay] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  const s = query.data;

  const run = async (fn: () => Promise<unknown>, done: string) => {
    setError(null);
    try {
      await fn();
      Alert.alert('Saved', done);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Settings') }} />
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      <Card>
        <Row label="Monthly contribution now" value={<MoneyText amount={s?.currentAmount} />} />
        <Row label="Last date to pay" value={s ? `${s.dueDay}th of the month` : '—'} />
        <Row label="Late penalty" value={s ? `₹${s.penaltyPerDay} per member per day after that` : '—'} />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Change the amount</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          The new amount applies from the month you choose. Months already billed keep their old amount.
        </Text>
        <Input label="New amount (₹)" keyboardType="decimal-pad" value={amount} onChangeText={setAmount} />
        <Input label="Applies from month (YYYY-MM)" autoCapitalize="none" value={from} onChangeText={setFrom} />
        <ErrorText>{error}</ErrorText>
        <Button
          title="Save new amount"
          loading={setRate.isPending}
          disabled={!/^\d+(\.\d{1,2})?$/.test(amount) || !/^\d{4}-\d{2}$/.test(from)}
          onPress={() =>
            void run(
              () => setRate.mutateAsync({ amount: Number(amount).toFixed(2), effectiveFrom: `${from}-01` }),
              `₹${Number(amount).toFixed(2)} will apply from ${formatMonth(`${from}-01`)}.`,
            )
          }
        />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Last date to pay</Text>
        <Input label="Day of the month (1-28)" keyboardType="number-pad" maxLength={2} value={day} onChangeText={setDay} />
        <Button
          title="Save last date"
          variant="secondary"
          loading={setDueDay.isPending}
          disabled={!/^\d{1,2}$/.test(day) || Number(day) < 1 || Number(day) > 28}
          onPress={() => void run(() => setDueDay.mutateAsync(Number(day)), `The last date to pay is day ${Number(day)} of each month (new months only).`)}
        />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Late penalty per day</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          Charged per member for every day after the last date to pay, until the day they paid. The admin can still adjust it for a single payment
          when approving.
        </Text>
        <Input label="Amount per day (₹)" keyboardType="decimal-pad" value={penalty} onChangeText={setPenaltyText} />
        <Button
          title="Save penalty"
          variant="secondary"
          loading={setPenalty.isPending}
          disabled={!/^\d+(\.\d{1,2})?$/.test(penalty)}
          onPress={() => void run(() => setPenalty.mutateAsync(Number(penalty).toFixed(2)), `The penalty is now ₹${Number(penalty).toFixed(2)} per member per day.`)}
        />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Loan interest per month</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          Now {loanSettings.data ? `${loanSettings.data.interestRateMonthly}%` : '…'} a month on the remaining principal. A new rate applies to loans created
          after this; existing loans keep theirs (change those by restructuring the loan).
        </Text>
        <Input label="Interest (% per month)" keyboardType="decimal-pad" value={loanRate} onChangeText={setLoanRate} />
        <Button
          title="Save loan interest"
          variant="secondary"
          loading={setLoanInterest.isPending}
          disabled={!/^\d{1,3}(\.\d{1,2})?$/.test(loanRate) || Number(loanRate) > 100}
          onPress={() => void run(() => setLoanInterest.mutateAsync(Number(loanRate).toFixed(2)), `New loans will use ${Number(loanRate).toFixed(2)}% a month.`)}
        />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Loan late penalty</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          Now ₹{loanSettings.data?.penaltyPerAccountPerDay ?? '…'} per account per day after the 10th, until the month's loan payment is made. A loan on 5
          accounts costs 5 times this each day.
        </Text>
        <Input label="Amount per account per day (₹)" keyboardType="decimal-pad" value={loanPenalty} onChangeText={setLoanPenaltyText} />
        <Button
          title="Save loan penalty"
          variant="secondary"
          loading={setLoanPenalty.isPending}
          disabled={!/^\d+(\.\d{1,2})?$/.test(loanPenalty)}
          onPress={() => void run(() => setLoanPenalty.mutateAsync(Number(loanPenalty).toFixed(2)), `The loan penalty is now ₹${Number(loanPenalty).toFixed(2)} per account per day.`)}
        />
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Largest loan per account</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          {loanSettings.data?.maxPerAccount ? `Now ${formatInr(loanSettings.data.maxPerAccount)} per account.` : 'No limit set.'} A loan can be at most the number of
          accounts it is taken on times this amount. Loans already created are not changed.
        </Text>
        <Input label="Amount per account (₹)" keyboardType="decimal-pad" value={loanLimit} onChangeText={setLoanLimitText} />
        <Button
          title="Save limit"
          variant="secondary"
          loading={setLoanLimit.isPending}
          disabled={!/^\d+(\.\d{1,2})?$/.test(loanLimit) || Number(loanLimit) <= 0}
          onPress={() => void run(() => setLoanLimit.mutateAsync(Number(loanLimit).toFixed(2)), `A loan can now be at most ₹${Number(loanLimit).toFixed(2)} per account.`)}
        />
        {loanSettings.data?.maxPerAccount ? (
          <>
            <Text style={{ height: spacing.sm }} />
            <Button title="Remove the limit" variant="secondary" onPress={() => void run(() => setLoanLimit.mutateAsync(null), 'There is no limit per account now.')} />
          </>
        ) : null}
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Opening balance</Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.md }}>
          The cash the society already had when you started using the app. You can correct it later; the earlier figure stays in the history.
        </Text>
        <Row label="Opening balance now" value={opening.data?.amount ? <MoneyText amount={opening.data.amount} /> : 'Not set'} />
        {opening.data?.asOfDate ? <Row label="As of" value={opening.data.asOfDate} /> : null}
        <Row label="Cash in hand now" value={<MoneyText amount={opening.data?.cashBalance} />} />
        <Input label="New opening balance (₹)" keyboardType="decimal-pad" value={openingAmount} onChangeText={setOpeningAmount} />
        <Input label="As of date (optional, YYYY-MM-DD)" autoCapitalize="none" value={openingDate} onChangeText={setOpeningDate} />
        {opening.data?.amount ? <Input label="Reason for the change" value={openingReason} onChangeText={setOpeningReason} /> : null}
        <Button
          title={opening.data?.amount ? 'Change opening balance' : 'Set opening balance'}
          variant="secondary"
          loading={setOpening.isPending}
          disabled={!/^\d+(\.\d{1,2})?$/.test(openingAmount) || (!!opening.data?.amount && openingReason.trim().length < 3)}
          onPress={() =>
            void run(async () => {
              await setOpening.mutateAsync({
                amount: Number(openingAmount).toFixed(2),
                asOfDate: openingDate.trim() || undefined,
                reason: openingReason.trim() || undefined,
              });
              setOpeningAmount('');
              setOpeningDate('');
              setOpeningReason('');
            }, 'The opening balance has been saved.')
          }
        />
        {opening.data && opening.data.history.length > 1 ? (
          <Text style={{ color: colors.muted, marginTop: spacing.sm }}>
            Earlier: {opening.data.history.filter((h) => h.status === 'REVERSED').map((h) => formatInr(h.amount)).join(', ')}
          </Text>
        ) : null}
      </Card>

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Amount history</Text>
        {s?.rates.map((r) => (
          <Row key={r.effectiveFrom} label={`From ${formatMonth(r.effectiveFrom)}`} value={<MoneyText amount={r.amount} />} />
        ))}
      </Card>
    </ScrollView>
  );
}
