import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { t } from '../../i18n';
import { useState } from 'react';
import { View } from 'react-native';
import { Text } from '../../components/AppText';
import { MemberPicker } from '../../components/MemberPicker';
import { colors, spacing } from '../../components/theme';
import { Button, Card, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useAssignMaster, useMember } from '../../services/api/members';
import { todayYmd } from '../../utils/dates';

/** Pick a new master (or clear it) and the date it takes effect. History of earlier masters is kept. */
export default function AssignMaster() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const member = useMember(id);
  const assign = useAssignMaster(id);
  const [effectiveFrom, setEffectiveFrom] = useState(todayYmd());
  const [error, setError] = useState<string | null>(null);

  const submit = async (masterMemberId: string | null) => {
    setError(null);
    try {
      await assign.mutateAsync({ masterMemberId, effectiveFrom });
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <Stack.Screen options={{ title: t('Change master') }} />
      <View style={{ padding: spacing.lg, paddingBottom: 0 }}>
        <Card>
          <Text style={{ color: colors.muted, marginBottom: spacing.sm }}>
            {member.data ? `Current master of ${member.data.name}: ${member.data.master?.name ?? 'none'}` : ' '}
          </Text>
          <Input label="Effective from (YYYY-MM-DD)" autoCapitalize="none" value={effectiveFrom} onChangeText={setEffectiveFrom} />
          <ErrorText>{error}</ErrorText>
          {member.data?.master ? (
            <Button title="Remove master" variant="danger" onPress={() => void submit(null)} loading={assign.isPending} />
          ) : null}
        </Card>
        <Text style={{ fontWeight: '600', color: colors.text }}>Choose the new master</Text>
      </View>
      <MemberPicker excludeId={id} onPick={(m) => void submit(m.id)} />
    </View>
  );
}
