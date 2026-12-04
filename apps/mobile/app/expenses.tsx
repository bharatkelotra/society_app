import type { ExpenseStatus } from '@society/shared';
import { t } from '../i18n';
import { Stack, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Button, Card, Chip, EmptyState, ErrorText, MoneyText } from '../components/ui';
import { useExpenses } from '../services/api/ledger';
import { useAuth } from '../store/auth';
import { formatDate } from '../utils/dates';

/** Admin: expenses, newest first. */
export default function Expenses() {
  const router = useRouter();
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const [status, setStatus] = useState<ExpenseStatus | undefined>('POSTED');
  const query = useExpenses(status);
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Expenses') }} />
      {isAdmin ? (
        <>
          <Button title="Add an expense" onPress={() => router.push('/expense/new')} />
          <Text style={{ height: spacing.sm }} />
        </>
      ) : null}
      <Button title="Categories" variant="secondary" onPress={() => router.push('/expense-categories')} />
      <View style={{ flexDirection: 'row', marginVertical: spacing.md }}>
        <Chip label="Active" selected={status === 'POSTED'} onPress={() => setStatus('POSTED')} />
        <Chip label="Reversed" selected={status === 'REVERSED'} onPress={() => setStatus('REVERSED')} />
        <Chip label="All" selected={status === undefined} onPress={() => setStatus(undefined)} />
      </View>
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.data.length === 0 ? <EmptyState title="No expenses" hint={isAdmin ? "Add the society's first expense with the button above." : undefined} /> : null}
      {query.data?.data.map((e) => (
        <Pressable key={e.id} onPress={() => router.push({ pathname: '/expense/[id]', params: { id: e.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexShrink: 1 }}>
                <Text style={{ fontWeight: '600', color: colors.text, fontSize: 16 }}>{e.category.name}</Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>
                  {formatDate(e.expenseDate)}
                  {e.payee ? ` · ${e.payee}` : ''} · {e.description}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <MoneyText amount={e.amount} style={{ fontWeight: '600' }} />
                {e.status === 'REVERSED' ? (
                  <View style={{ marginTop: 4 }}>
                    <Badge label="REVERSED" tone="muted" />
                  </View>
                ) : null}
              </View>
            </View>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
