import { useRouter } from 'expo-router';
import { ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { colors, spacing } from '../../components/theme';
import { Button, Card } from '../../components/ui';
import { useUnreadCount } from '../../services/api/receipts';
import { useAuth } from '../../store/auth';

export default function More() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const unread = useUnreadCount().data?.unread ?? 0;
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }}>
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{user?.mobile}</Text>
        <Text style={{ color: colors.muted, marginTop: spacing.xs }}>{user?.roles.join(', ')}</Text>
      </Card>
      <Button title={unread > 0 ? `Notifications (${unread} new)` : 'Notifications'} onPress={() => router.push('/notifications')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="Receipts" variant="secondary" onPress={() => router.push('/receipts')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="Society balance" variant="secondary" onPress={() => router.push('/balance')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="Reports" variant="secondary" onPress={() => router.push('/reports')} />
      <Text style={{ height: spacing.sm }} />
      <Button title="Master members" variant="secondary" onPress={() => router.push('/masters')} />
      <Text style={{ height: spacing.sm }} />
      <Button title={isAdmin ? 'Payments to review' : 'Contribution payments'} variant="secondary" onPress={() => router.push('/payments')} />
      <Text style={{ height: spacing.sm }} />
      {isAdmin ? (
        <>
          <Button title="Settings" variant="secondary" onPress={() => router.push('/settings')} />
          <Text style={{ height: spacing.sm }} />
          <Button title="Users & roles" variant="secondary" onPress={() => router.push('/users')} />
          <Text style={{ height: spacing.sm }} />
        </>
      ) : null}
      {user?.memberId ? (
        <>
          <Button title="My profile" variant="secondary" onPress={() => router.push(`/member/${user.memberId}`)} />
          <Text style={{ height: spacing.sm }} />
        </>
      ) : null}
      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Language / भाषा</Text>
      <LanguageSwitch />
      <Text style={{ height: spacing.md }} />
      <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
    </ScrollView>
  );
}
