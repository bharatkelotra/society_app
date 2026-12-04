import { zodResolver } from '@hookform/resolvers/zod';
import { t } from '../../i18n';
import { createMemberSchema, MemberDto } from '@society/shared';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ActivityIndicator, ScrollView, Switch, View } from 'react-native';
import { Text } from '../../components/AppText';
import { z } from 'zod';
import { MemberPicker } from '../../components/MemberPicker';
import { colors, spacing } from '../../components/theme';
import { Button, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useCreateMember, useMember, useUpdateMember } from '../../services/api/members';
import { todayYmd } from '../../utils/dates';

// Create and edit share the form; the master is chosen separately when editing (it has its own effective date).
const formSchema = createMemberSchema.pick({ name: true, mobileNumber: true, joiningDate: true }).extend({ isMaster: z.boolean() });
type FormValues = z.infer<typeof formSchema>;

export default function MemberForm() {
  const { id } = useLocalSearchParams<{ id?: string }>();
  const editing = !!id;
  const router = useRouter();
  const existing = useMember(id ?? '');
  if (editing && existing.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  return <FormBody id={id} defaults={existing.data} router={router} />;
}

function FormBody({
  id,
  defaults,
  router,
}: {
  id?: string;
  defaults?: MemberDto;
  router: ReturnType<typeof useRouter>;
}) {
  const create = useCreateMember();
  const update = useUpdateMember(id ?? '');
  const [master, setMaster] = useState<{ id: string; name: string } | null>(null);
  const [picking, setPicking] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    setError,
    formState: { errors, isSubmitting },
  } = useForm<FormValues>({
    resolver: zodResolver(formSchema),
    defaultValues: {
      name: defaults?.name ?? '',
      mobileNumber: defaults?.mobileNumber ?? '',
      joiningDate: defaults?.joiningDate ?? todayYmd(),
      isMaster: defaults?.isMaster ?? false,
    },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      if (id) {
        await update.mutateAsync(values);
        router.back();
      } else {
        const created = await create.mutateAsync({ ...values, masterMemberId: master?.id ?? null });
        router.replace(`/member/${created.id}`);
      }
    } catch (e) {
      if (e instanceof ApiError) {
        e.details?.forEach((d) => d.field && setError(d.field as keyof FormValues, { message: d.issue }));
        setServerError(e.message);
      } else setServerError('Something went wrong. Please try again.');
    }
  });

  if (picking) {
    return (
      <>
        <Stack.Screen options={{ title: t('Choose master') }} />
        <MemberPicker onPick={(m) => { setMaster({ id: m.id, name: m.name }); setPicking(false); }} />
      </>
    );
  }

  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t(id ? 'Edit member' : 'Add member') }} />
      <Controller control={control} name="name" render={({ field }) => (
        <Input label="Full name" value={field.value} onChangeText={field.onChange} error={errors.name?.message} />
      )} />
      <Controller control={control} name="mobileNumber" render={({ field }) => (
        <Input label="Mobile number" keyboardType="number-pad" maxLength={10} value={field.value} onChangeText={field.onChange} error={errors.mobileNumber?.message} />
      )} />
      <Controller control={control} name="joiningDate" render={({ field }) => (
        <Input label="Joining date (YYYY-MM-DD)" autoCapitalize="none" value={field.value} onChangeText={field.onChange} error={errors.joiningDate?.message} />
      )} />
      <Controller control={control} name="isMaster" render={({ field }) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.lg }}>
          <Text style={{ color: colors.text }}>Can act as a master member</Text>
          <Switch value={field.value} onValueChange={field.onChange} />
        </View>
      )} />
      {!id ? (
        <View style={{ marginBottom: spacing.lg }}>
          <Text style={{ color: colors.muted, marginBottom: spacing.xs }}>Master member (optional)</Text>
          <Button title={master ? `Master: ${master.name} (change)` : 'Choose master'} variant="secondary" onPress={() => setPicking(true)} />
          {master ? (
            <View style={{ marginTop: spacing.sm }}>
              <Button title="Clear master" variant="secondary" onPress={() => setMaster(null)} />
            </View>
          ) : null}
        </View>
      ) : null}
      <ErrorText>{serverError}</ErrorText>
      <Button title={id ? 'Save changes' : 'Create member'} onPress={onSubmit} loading={isSubmitting} />
    </ScrollView>
  );
}
