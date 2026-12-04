import { ROLE_CODES, RoleCode } from '@society/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, ScrollView, Switch, View } from 'react-native';
import { Text } from '../../components/AppText';
import { Alert, t } from '../../i18n';
import { colors, spacing } from '../../components/theme';
import { Button, Card, Chip, EmptyState, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useResetPassword, useUpdateUser, useUsers } from '../../services/api/members';

const ROLE_LABEL: Record<RoleCode, string> = { ADMIN: 'Admin', MASTER_MEMBER: 'Master', GENERAL_MEMBER: 'Member' };

export default function EditUser() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const users = useUsers();
  const user = users.data?.find((u) => u.id === id);
  const update = useUpdateUser(id);
  const reset = useResetPassword(id);
  const [roles, setRoles] = useState<RoleCode[]>([]);
  const [canRecord, setCanRecord] = useState(false);
  const [tempPassword, setTempPassword] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (user) {
      setRoles(user.roles);
      setCanRecord(user.canRecordPayments);
    }
  }, [user]);

  if (users.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  if (!user) return <EmptyState title="User not found" />;

  const run = async (fn: () => Promise<unknown>, done?: () => void) => {
    setError(null);
    try {
      await fn();
      done?.();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  };

  const toggleRole = (r: RoleCode) =>
    setRoles((cur) => (cur.includes(r) ? cur.filter((x) => x !== r) : [...cur, r]));

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t(user.member?.name ?? user.mobileNumber) }} />
      <Card>
        <Text style={{ color: colors.muted }}>Signs in with {user.mobileNumber}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>Status: {user.status === 'ACTIVE' ? 'Active' : 'Disabled'}</Text>
      </Card>

      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Roles</Text>
      <View style={{ flexDirection: 'row', marginBottom: spacing.lg }}>
        {ROLE_CODES.map((r) => (
          <Chip key={r} label={ROLE_LABEL[r]} selected={roles.includes(r)} onPress={() => toggleRole(r)} />
        ))}
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.lg }}>
        <Text style={{ color: colors.text }}>Allowed to record payments</Text>
        <Switch value={canRecord} onValueChange={setCanRecord} />
      </View>
      <ErrorText>{error}</ErrorText>
      <Button
        title="Save roles"
        loading={update.isPending}
        disabled={roles.length === 0}
        onPress={() => void run(() => update.mutateAsync({ roles, canRecordPayments: canRecord }), () => router.back())}
      />

      <Card style={{ marginTop: spacing.xl }}>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Reset password</Text>
        <Input label="New temporary password (min 8 characters)" secureTextEntry autoCapitalize="none" value={tempPassword} onChangeText={setTempPassword} />
        <Button
          title="Reset password"
          variant="secondary"
          loading={reset.isPending}
          disabled={tempPassword.length < 8}
          onPress={() =>
            void run(
              () => reset.mutateAsync({ temporaryPassword: tempPassword }),
              () => {
                setTempPassword('');
                Alert.alert('Password reset', 'The user must sign in with the temporary password and choose a new one.');
              },
            )
          }
        />
      </Card>

      <Button
        title={user.status === 'ACTIVE' ? 'Disable login' : 'Enable login'}
        variant={user.status === 'ACTIVE' ? 'danger' : 'primary'}
        loading={update.isPending}
        onPress={() => void run(() => update.mutateAsync({ status: user.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE' }))}
      />
    </ScrollView>
  );
}
