import { zodResolver } from '@hookform/resolvers/zod';
import { LoginInput, loginSchema } from '@society/shared';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { KeyboardAvoidingView, Platform, ScrollView } from 'react-native';
import { Text } from '../../components/AppText';
import { LanguageSwitch } from '../../components/LanguageSwitch';
import { SafeAreaView } from 'react-native-safe-area-context';
import { colors, spacing } from '../../components/theme';
import { Button, ErrorText, Input } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useAuth } from '../../store/auth';

export default function LoginScreen() {
  const { signIn } = useAuth();
  const [serverError, setServerError] = useState<string | null>(null);
  const {
    control,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm<LoginInput>({ resolver: zodResolver(loginSchema), defaultValues: { mobile: '', password: '' } });

  const onSubmit = handleSubmit(async (values) => {
    setServerError(null);
    try {
      await signIn(values);
    } catch (e) {
      setServerError(e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');
    }
  });

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          contentContainerStyle={{ padding: spacing.xl, flexGrow: 1, justifyContent: 'center' }}
          keyboardShouldPersistTaps="handled"
        >
          <Text style={{ fontSize: 28, fontWeight: '700', color: colors.text, marginBottom: spacing.sm }}>
            Society Manager
          </Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.xl }}>
            Sign in with your registered mobile number.
          </Text>
          <Controller
            control={control}
            name="mobile"
            render={({ field }) => (
              <Input
                label="Mobile number"
                keyboardType="number-pad"
                maxLength={10}
                autoComplete="tel"
                value={field.value}
                onChangeText={field.onChange}
                error={errors.mobile?.message}
              />
            )}
          />
          <Controller
            control={control}
            name="password"
            render={({ field }) => (
              <Input
                label="Password"
                secureTextEntry
                autoCapitalize="none"
                autoComplete="password"
                value={field.value}
                onChangeText={field.onChange}
                error={errors.password?.message}
              />
            )}
          />
          <ErrorText>{serverError}</ErrorText>
          <Button title="Sign in" onPress={onSubmit} loading={isSubmitting} />
          <Text style={{ height: spacing.lg }} />
          <LanguageSwitch />
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}
