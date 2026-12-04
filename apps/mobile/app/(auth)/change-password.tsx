import { zodResolver } from '@hookform/resolvers/zod';
import { ChangePasswordInput, changePasswordSchema } from '@society/shared';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '../../components/theme';
import { Button, ErrorText, Input } from '../../components/ui';
import { api, ApiError } from '../../services/api/client';
import { useAuth } from '../../store/auth';

/** Shown after first login with a temporary password (users.must_change_password). */
export default function ChangePasswordScreen() {
  const { signOut } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<ChangePasswordInput>({
    resolver: zodResolver(changePasswordSchema),
    defaultValues: { currentPassword: '', newPassword: '' },
  });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await api('/auth/change-password', { body: values });
      // The server signs out all sessions after a password change: sign in again with the new password.
      await signOut();
    } catch (e) {
      setServerError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={{ padding: spacing.xl }} keyboardShouldPersistTaps="handled">
        <Text style={{ fontSize: 22, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
          Set a new password
        </Text>
        <Text style={{ color: colors.muted, marginBottom: spacing.xl }}>
          For security you must replace your temporary password before continuing.
        </Text>
        <Controller
          control={control}
          name="currentPassword"
          render={({ field }) => (
            <Input
              label="Current password"
              secureTextEntry
              autoCapitalize="none"
              value={field.value}
              onChangeText={field.onChange}
              error={errors.currentPassword?.message}
            />
          )}
        />
        <Controller
          control={control}
          name="newPassword"
          render={({ field }) => (
            <Input
              label="New password (min 8 characters)"
              secureTextEntry
              autoCapitalize="none"
              value={field.value}
              onChangeText={field.onChange}
              error={errors.newPassword?.message}
            />
          )}
        />
        <ErrorText>{serverError}</ErrorText>
        <Button title="Change password" onPress={onSubmit} loading={isSubmitting} />
      </ScrollView>
    </SafeAreaView>
  );
}
