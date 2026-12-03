import { ScrollView } from 'react-native';
import { colors, spacing } from './theme';
import { Card, EmptyState } from './ui';

/** Stand-in for screens that are built in later phases. */
export function Placeholder({ title, phase }: { title: string; phase: number }) {
  return (
    <ScrollView style={{ backgroundColor: colors.bg }} contentContainerStyle={{ padding: spacing.lg }}>
      <Card>
        <EmptyState title={title} hint={`Coming in Phase ${phase}.`} />
      </Card>
    </ScrollView>
  );
}
