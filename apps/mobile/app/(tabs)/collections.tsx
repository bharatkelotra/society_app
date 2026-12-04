import type { CollectionDto } from '@society/shared';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../../components/AppText';
import { CollectionRow } from '../../components/CollectionRow';
import { colors, spacing } from '../../components/theme';
import { Button, Card, Chip, EmptyState, ErrorText, MoneyText } from '../../components/ui';
import { useMemberCollections, useMonthCollections, usePayments } from '../../services/api/collections';
import { useAuth } from '../../store/auth';
import { addMonths, formatMonth } from '../../utils/collections';
import { formatInr } from '../../utils/money';
import { todayYmd } from '../../utils/dates';

type Filter = 'ALL' | 'PENDING' | 'PAID';

export default function Collections() {
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const isMaster = user?.roles.includes('MASTER_MEMBER') ?? false;
  const showOverview = true; // everyone sees every member's dues (D-089); only paying is limited
  const showMine = !!user?.memberId && !isAdmin;
  void isMaster;

  const currentMonth = `${todayYmd().slice(0, 7)}-01`;
  const [month, setMonth] = useState(currentMonth);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [selected, setSelected] = useState<Set<string>>(new Set());

  const overview = useMonthCollections(month);
  const mine = useMemberCollections(showMine ? user?.memberId : null, 6);
  const pending = usePayments({ status: 'PENDING_APPROVAL' });

  const open = (c: CollectionDto) => {
    if (c.payment) router.push({ pathname: '/payment/[id]', params: { id: c.payment.id } });
    else if (c.canPay)
      router.push({
        pathname: '/collection/pay',
        params: { collectionId: c.id, memberName: c.member.name, month: c.collectionMonth, amount: c.expectedAmount },
      });
  };

  const rows = (overview.data?.data ?? []).filter((c) => filter === 'ALL' || c.status === filter);

  // A master picks several unpaid dues of their members and submits ONE claim for all of them.
  const selectable = (c: CollectionDto) => c.status === 'PENDING' && !c.payment && c.canPay;
  // Rows that were just submitted stop being selectable, so they drop out of the selection by themselves.
  const chosen = (overview.data?.data ?? []).filter((c) => selected.has(c.id) && selectable(c));
  const chosenTotal = chosen.reduce((sum, c) => sum + Math.round(Number(c.expectedAmount) * 100), 0) / 100;
  const toggle = (c: CollectionDto) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(c.id)) next.delete(c.id);
      else next.add(c.id);
      return next;
    });
  const submitSelected = () =>
    router.push({
      pathname: '/collection/pay-batch',
      params: { ids: chosen.map((c) => c.id).join(','), count: String(chosen.length), total: chosenTotal.toFixed(2), month },
    });
  const summary = overview.data?.summary;
  const refreshing = overview.isRefetching || mine.isRefetching;
  const refresh = () => {
    void overview.refetch();
    if (showMine) void mine.refetch();
    void pending.refetch();
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} />}
    >
      {isAdmin && (pending.data?.meta.total ?? 0) > 0 ? (
        <Button
          title={`Payments waiting for approval (${pending.data?.meta.total})`}
          onPress={() => router.push('/payments')}
        />
      ) : null}
      {isAdmin && (pending.data?.meta.total ?? 0) > 0 ? <View style={{ height: spacing.md }} /> : null}

      {showMine ? (
        <>
          <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>My monthly dues</Text>
          {mine.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
          {mine.isError ? <ErrorText>{(mine.error as Error).message}</ErrorText> : null}
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {(mine.data ?? []).map((c) => (
              <CollectionRow key={c.id} item={c} onPress={() => open(c)} />
            ))}
            {mine.data?.length === 0 ? <EmptyState title="No dues yet" /> : null}
          </Card>
        </>
      ) : null}

      {showOverview ? (
        <>
          <Text style={{ fontSize: 17, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
            Collections
          </Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md }}>
            <Pressable accessibilityRole="button" onPress={() => { setSelected(new Set()); setMonth(addMonths(month, -1)); }} hitSlop={12}>
              <Text style={{ fontSize: 22, color: colors.primary, paddingHorizontal: spacing.md }}>‹</Text>
            </Pressable>
            <Text style={{ fontSize: 17, fontWeight: '600', color: colors.text }}>{formatMonth(month)}</Text>
            <Pressable
              accessibilityRole="button"
              disabled={month >= currentMonth}
              onPress={() => { setSelected(new Set()); setMonth(addMonths(month, 1)); }}
              hitSlop={12}
            >
              <Text style={{ fontSize: 22, color: month >= currentMonth ? colors.border : colors.primary, paddingHorizontal: spacing.md }}>›</Text>
            </Pressable>
          </View>

          {summary ? (
            <Card>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <View>
                  <Text style={{ color: colors.muted }}>Collected</Text>
                  <MoneyText amount={summary.totalCollected} style={{ fontSize: 20, fontWeight: '700', color: colors.success }} />
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ color: colors.muted }}>Expected</Text>
                  <MoneyText amount={summary.totalExpected} style={{ fontSize: 20, fontWeight: '700' }} />
                </View>
              </View>
              <Text style={{ color: colors.muted, marginTop: spacing.sm }}>
                {summary.paidCount} paid · {summary.pendingCount} pending
                {Number(summary.totalPenaltyCollected) > 0 ? ` · ${formatInr(summary.totalPenaltyCollected)} penalty collected` : ''}
              </Text>
            </Card>
          ) : null}

          <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
            {(['ALL', 'PENDING', 'PAID'] as Filter[]).map((f) => (
              <Chip key={f} label={f === 'ALL' ? 'All' : f === 'PENDING' ? 'Not paid' : 'Paid'} selected={filter === f} onPress={() => setFilter(f)} />
            ))}
          </ScrollView>

          {!isAdmin && (overview.data?.data ?? []).some((c) => selectable(c)) ? (
            <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>
              Everyone can see every member's dues. Tick the dues you are paying for and submit them together; the admin approves them.
            </Text>
          ) : null}
          {overview.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
          {overview.isError ? (
            <>
              <ErrorText>{(overview.error as Error).message}</ErrorText>
              <Button title="Retry" variant="secondary" onPress={() => void overview.refetch()} />
            </>
          ) : null}
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            {rows.map((c) => (
              <CollectionRow
                key={c.id}
                item={c}
                showMember
                selected={!isAdmin && selectable(c) ? selected.has(c.id) : undefined}
                onPress={() => (isAdmin ? open(c) : selectable(c) ? toggle(c) : c.payment ? open(c) : undefined)}
              />
            ))}
            {!overview.isLoading && rows.length === 0 ? <EmptyState title="Nothing to show for this month" /> : null}
          </Card>
          {!isAdmin && (overview.data?.data ?? []).some((c) => selectable(c)) ? (
            <>
              <Button
                title={chosen.length ? `Submit ${chosen.length} selected · ${formatInr(chosenTotal.toFixed(2))}` : 'Select dues to submit'}
                disabled={chosen.length === 0}
                onPress={submitSelected}
              />
              <View style={{ height: spacing.sm }} />
              <Button
                title="Select all unpaid"
                variant="secondary"
                onPress={() => setSelected(new Set((overview.data?.data ?? []).filter(selectable).map((c) => c.id)))}
              />
            </>
          ) : null}
        </>
      ) : null}

      {!showOverview && !showMine ? <EmptyState title="Your account is not linked to a member yet" hint="Ask an admin to link your login to your member record." /> : null}
    </ScrollView>
  );
}
