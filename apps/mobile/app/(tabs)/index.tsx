import { ScrollView, Text } from 'react-native';
import { colors, spacing } from '../../components/theme';
import { Card } from '../../components/ui';
import { useAuth } from '../../store/auth';

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }}>
      <Card>
        <Text style={{ fontSize: 18, fontWeight: '600', color: colors.text }}>Welcome</Text>
        <Text style={{ color: colors.muted, marginTop: spacing.xs }}>
          Signed in as {user?.mobile} ({user?.roles.join(', ')})
        </Text>
      </Card>
      <Card>
        <Text style={{ color: colors.muted }}>
          Society balance, collections and loan summaries appear here from Phase 7.
        </Text>
      </Card>
    </ScrollView>
  );
}
