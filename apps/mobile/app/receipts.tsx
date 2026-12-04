import { Stack, useRouter } from 'expo-router';
import { t } from '../i18n';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Card, EmptyState, ErrorText, MoneyText } from '../components/ui';
import { useReceipts } from '../services/api/receipts';
import { formatDate } from '../utils/dates';

/** Every receipt, newest first (readable by every member, D-089). */
export default function Receipts() {
  const router = useRouter();
  const query = useReceipts();
  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Receipts') }} />
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.data.length === 0 ? <EmptyState title="No receipts yet" hint="A receipt is created whenever a payment is confirmed." /> : null}
      {query.data?.data.map((r) => (
        <Pressable key={r.id} onPress={() => router.push({ pathname: '/receipt/[id]', params: { id: r.id } })}>
          <Card>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View style={{ flexShrink: 1 }}>
                <Text style={{ fontWeight: '700', color: colors.text }}>
                  {r.receiptNumber} {r.status === 'VOID' ? <Badge label="VOID" tone="danger" /> : null}
                </Text>
                <Text style={{ color: colors.muted, marginTop: 2 }}>
                  {r.member.name} · {r.title} · {formatDate(r.paymentDate)}
                </Text>
              </View>
              <MoneyText amount={r.totalAmount} style={{ fontWeight: '600' }} />
            </View>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
