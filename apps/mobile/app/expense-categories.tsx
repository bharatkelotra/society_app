import { Stack } from 'expo-router';
import { t } from '../i18n';
import { useState } from 'react';
import { ActivityIndicator, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Badge, Button, Card, ErrorText, Input } from '../components/ui';
import { ApiError } from '../services/api/client';
import { useExpenseCategories, useSaveCategory } from '../services/api/ledger';
import { useAuth } from '../store/auth';

/** Admin: the list of expense categories. They are switched off, never deleted. */
export default function ExpenseCategories() {
  const isAdmin = useAuth().user?.roles.includes('ADMIN') ?? false;
  const query = useExpenseCategories();
  const save = useSaveCategory();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const run = async (v: { id?: string; name?: string; active?: boolean }) => {
    setError(null);
    try {
      await save.mutateAsync(v);
      if (!v.id) setName('');
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Something went wrong.');
    }
  };
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: t('Expense categories') }} />
      {isAdmin ? (
        <Card>
          <Input label="New category" value={name} onChangeText={setName} />
          <ErrorText>{error}</ErrorText>
          <Button title="Add category" loading={save.isPending} disabled={name.trim().length < 2} onPress={() => void run({ name: name.trim() })} />
        </Card>
      ) : null}
      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.data?.map((c) => (
        <Card key={c.id}>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ color: c.active ? colors.text : colors.muted, fontSize: 16 }}>
              {c.name} {c.active ? null : <Badge label="OFF" tone="muted" />}
            </Text>
            {isAdmin ? <Button title={c.active ? 'Off' : 'On'} variant="secondary" onPress={() => void run({ id: c.id, active: !c.active })} /> : null}
          </View>
        </Card>
      ))}
    </ScrollView>
  );
}
