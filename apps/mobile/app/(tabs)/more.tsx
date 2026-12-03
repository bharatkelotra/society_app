import { useRouter } from 'expo-router';
import { ScrollView, Text } from 'react-native';
import { colors, spacing } from '../../components/theme';
import { Button, Card } from '../../components/ui';
import { useAuth } from '../../store/auth';

export default function More() {
  const router = useRouter();
  const { user, signOut } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const isMaster = user?.roles.includes('MASTER_MEMBER') ?? false;
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }}>
      <Card>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{user?.mobile}</Text>
        <Text style={{ color: colors.muted, marginTop: spacing.xs }}>{user?.roles.join(', ')}</Text>
      </Card>
      {isAdmin || isMaster ? (
        <>
          <Button title="Master members" variant="secondary" onPress={() => router.push('/masters')} />
          <Text style={{ height: spacing.sm }} />
        </>
      ) : null}
      {isAdmin ? (
        <>
          <Button title="Society balance" onPress={() => router.push('/balance')} />
          <Text style={{ height: spacing.sm }} />
          <Button title="Payments to review" variant="secondary" onPress={() => router.push('/payments')} />
          <Text style={{ height: spacing.sm }} />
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
      <Button title="Sign out" variant="secondary" onPress={() => void signOut()} />
    </ScrollView>
  );
}
