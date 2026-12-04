import { Stack, useRouter } from 'expo-router';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { Alert, t } from '../i18n';
import { colors, spacing } from '../components/theme';
import { Button, Card, EmptyState, ErrorText } from '../components/ui';
import { useMarkAllRead, useMarkRead, useNotifications, useRunReminders } from '../services/api/receipts';
import { useAuth } from '../store/auth';

const timeAgo = (iso: string) => {
  const mins = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins} min ago`;
  if (mins < 1440) return `${Math.round(mins / 60)} h ago`;
  return `${Math.round(mins / 1440)} d ago`;
};

/** The signed-in user's notifications: tap one to mark it read and open what it is about. */
export default function Notifications() {
  const router = useRouter();
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const query = useNotifications();
  const markRead = useMarkRead();
  const markAll = useMarkAllRead();
  const run = useRunReminders();

  const open = (n: { id: string; read: boolean; relatedType: string | null; relatedId: string | null }) => {
    if (!n.read) markRead.mutate(n.id);
    if (!n.relatedId) return;
    if (n.relatedType === 'receipt') router.push({ pathname: '/receipt/[id]', params: { id: n.relatedId } });
    else if (n.relatedType === 'loan') router.push({ pathname: '/loan/[id]', params: { id: n.relatedId } });
    else if (n.relatedType === 'payment') router.push({ pathname: '/payment/[id]', params: { id: n.relatedId } });
    else if (n.relatedType === 'loan_payment') router.push({ pathname: '/loan-payment/[id]', params: { id: n.relatedId } });
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: t('Notifications') }} />
      <Button title="Mark all as read" variant="secondary" disabled={(query.data?.unread ?? 0) === 0} loading={markAll.isPending} onPress={() => markAll.mutate()} />
      {isAdmin ? (
        <>
          <Text style={{ height: spacing.sm }} />
          <Button
            title="Send today's overdue reminders now"
            variant="secondary"
            loading={run.isPending}
            onPress={() =>
              run.mutate(undefined, {
                onSuccess: (r) => Alert.alert('Reminders', r.memberReminders + r.masterSummaries === 0 ? 'Nothing new to send today.' : `${r.memberReminders} member reminders and ${r.masterSummaries} master summaries were sent.`),
              })
            }
          />
          <Text style={{ color: colors.muted, marginTop: spacing.xs }}>The server also sends them by itself every day at 9 am.</Text>
        </>
      ) : null}
      <View style={{ height: spacing.md }} />
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {query.data?.data.length === 0 ? <EmptyState title="No notifications" hint="Payment receipts, loan updates and overdue reminders show up here." /> : null}
      {query.data?.data.map((n) => (
        <Pressable key={n.id} onPress={() => open(n)}>
          <Card style={n.read ? undefined : { borderColor: colors.primary }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ fontWeight: n.read ? '500' : '800', color: colors.text, flexShrink: 1 }}>
                {n.read ? '' : '● '}
                {n.title}
              </Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{timeAgo(n.createdAt)}</Text>
            </View>
            <Text style={{ color: colors.muted, marginTop: spacing.xs }}>{n.message}</Text>
          </Card>
        </Pressable>
      ))}
    </ScrollView>
  );
}
