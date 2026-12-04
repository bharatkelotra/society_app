import type { MemberDto } from '@society/shared';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { colors, spacing } from './theme';
import { Badge } from './ui';

export function MemberRow({ member, onPress }: { member: MemberDto; onPress?: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      style={({ pressed }) => ({
        backgroundColor: pressed ? colors.bg : colors.card,
        borderBottomWidth: 1,
        borderBottomColor: colors.border,
        paddingVertical: spacing.md,
        paddingHorizontal: spacing.lg,
      })}
    >
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text, flexShrink: 1 }}>{member.name}</Text>
        {member.isMaster ? <Badge label="MASTER" tone="success" /> : null}
        {member.status === 'INACTIVE' ? <Badge label="INACTIVE" tone="danger" /> : null}
      </View>
      <Text style={{ color: colors.muted, marginTop: 2 }}>
        {member.memberCode} · {member.mobileNumber}
        {member.master ? ` · Master: ${member.master.name}` : ''}
      </Text>
    </Pressable>
  );
}
