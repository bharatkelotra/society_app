import { Stack, useRouter } from 'expo-router';
import { t } from '../i18n';
import { useState } from 'react';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Card, Chip, EmptyState, ErrorText, MoneyText } from '../components/ui';
import { usePayments } from '../services/api/collections';
import { formatMonth, MODE_LABEL, PAYMENT_STATUS_LABEL } from '../utils/collections';
import { formatDate } from '../utils/dates';
import type { PaymentStatus } from '@society/shared';

const FILTERS: { key: PaymentStatus | undefined; label: string }[] = [
  { key: 'PENDING_APPROVAL', label: 'Awaiting approval' },
  { key: 'CONFIRMED', label: 'Paid' },
  { key: 'REJECTED', label: 'Rejected' },
  { key: undefined, label: 'All' },
];

/** The admin's list of payments to review (and the history of what was reviewed). */
export default function Payments() {
  const router = useRouter();
  const [status, setStatus] = useState<PaymentStatus | undefined>('PENDING_APPROVAL');
  const query = usePayments({ status });

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Payments') }} />
      <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
        {FILTERS.map((f) => (
          <Chip key={f.label} label={f.label} selected={status === f.key} onPress={() => setStatus(f.key)} />
        ))}
      </ScrollView>
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.data.length === 0 ? <EmptyState title="Nothing here" hint={status === 'PENDING_APPROVAL' ? 'No payments are waiting for approval.' : undefined} /> : null}
      {query.data?.data.map((p) => (
        <Pressable key={p.id} onPress={() => router.push({ pathname: '/payment/[id]', params: { id: p.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexShrink: 1 }}>
                <Text style={{ fontWeight: '600', color: colors.text, fontSize: 16 }}>{p.member.name}</Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>
                  {p.collection ? formatMonth(p.collection.collectionMonth) : ''} · {MODE_LABEL[p.paymentMode]} · {formatDate(p.paymentDate)}
                  {p.batchId ? ' · batch' : ''}
                </Text>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <MoneyText amount={p.amount} style={{ fontWeight: '600' }} />
                <View style={{ marginTop: 4 }}>
                  <Badge label={PAYMENT_STATUS_LABEL[p.status].toUpperCase()} tone={p.status === 'CONFIRMED' ? 'success' : p.status === 'PENDING_APPROVAL' ? 'warn' : 'danger'} />
                </View>
              </View>
            </View>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
