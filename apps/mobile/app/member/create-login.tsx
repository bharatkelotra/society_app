import { zodResolver } from '@hookform/resolvers/zod';
import { t } from '../../i18n';
import { ROLE_CODES, RoleCode } from '@society/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ActivityIndicator, ScrollView, Switch, View } from 'react-native';
import { Text } from '../../components/AppText';
import { z } from 'zod';
import { colors, spacing } from '../../components/theme';
import { Button, Card, Chip, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useCreateUser, useMember } from '../../services/api/members';

const schema = z.object({ temporaryPassword: z.string().min(8, 'At least 8 characters').max(72) });

const ROLE_LABEL: Record<RoleCode, string> = { ADMIN: 'Admin', MASTER_MEMBER: 'Master', GENERAL_MEMBER: 'Member' };

/** Creates the app login for a member. The member must change the temporary password at first sign-in. */
export default function CreateLogin() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const member = useMember(id);
  const create = useCreateUser();
  const [role, setRole] = useState<RoleCode | null>(null);
  const [canRecord, setCanRecord] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<{ temporaryPassword: string }>({ resolver: zodResolver(schema), defaultValues: { temporaryPassword: '' } });

  if (member.isLoading || !member.data) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  const m = member.data;
  const chosen: RoleCode = role ?? (m.isMaster ? 'MASTER_MEMBER' : 'GENERAL_MEMBER');

  const onSubmit = handleSubmit(async ({ temporaryPassword }) => {
    setError(null);
    try {
      await create.mutateAsync({ memberId: m.id, mobileNumber: m.mobileNumber, temporaryPassword, roles: [chosen], canRecordPayments: canRecord });
      router.back();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Create app login') }} />
      <Card>
        <Text style={{ color: colors.text, fontWeight: '600' }}>{m.name}</Text>
        <Text style={{ color: colors.muted }}>Signs in with {m.mobileNumber}</Text>
      </Card>
      <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Role</Text>
      <View style={{ flexDirection: 'row', marginBottom: spacing.lg }}>
        {ROLE_CODES.map((r) => (
          <Chip key={r} label={ROLE_LABEL[r]} selected={chosen === r} onPress={() => setRole(r)} />
        ))}
      </View>
      <Controller control={control} name="temporaryPassword" render={({ field }) => (
        <Input label="Temporary password (min 8 characters)" secureTextEntry autoCapitalize="none" value={field.value} onChangeText={field.onChange} error={errors.temporaryPassword?.message} />
      )} />
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.lg }}>
        <Text style={{ color: colors.text }}>Allowed to record payments</Text>
        <Switch value={canRecord} onValueChange={setCanRecord} />
      </View>
      <ErrorText>{error}</ErrorText>
      <Button title="Create login" onPress={onSubmit} loading={isSubmitting} />
    </ScrollView>
  );
}
