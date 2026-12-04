import type { CollectionDto } from '@society/shared';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { DUE_LABEL, DUE_TONE, dueState, formatMonth } from '../utils/collections';
import { formatDate } from '../utils/dates';
import { formatInr } from '../utils/money';
import { colors, spacing } from './theme';
import { Badge, MoneyText } from './ui';

/** One due month. `showMember` adds the member's name; `selected` (when defined) shows a checkbox for multi-select. */
export function CollectionRow({
  item,
  showMember,
  selected,
  onPress,
}: {
  item: CollectionDto;
  showMember?: boolean;
  selected?: boolean;
  onPress?: () => void;
}) {
  const state = dueState(item);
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
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        {selected !== undefined ? (
          <Ionicons
            name={selected ? 'checkbox' : 'square-outline'}
            size={24}
            color={selected ? colors.primary : colors.muted}
            style={{ marginRight: spacing.md }}
          />
        ) : null}
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>
            {showMember ? item.member.name : formatMonth(item.collectionMonth)}
          </Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>
            {showMember ? `${item.member.memberCode} · ` : ''}pay by {formatDate(item.dueDate)}
          </Text>
          {item.status === 'PENDING' && !item.payment && item.daysLate > 0 ? (
            <Text style={{ color: colors.danger, fontSize: 12, marginTop: 2 }}>
              {item.daysLate} {item.daysLate === 1 ? 'day' : 'days'} late · penalty so far {formatInr(item.penaltyDue)}
            </Text>
          ) : null}
          {item.status === 'PAID' && Number(item.penaltyPaid) > 0 ? (
            <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>incl. {formatInr(item.penaltyPaid)} late penalty</Text>
          ) : null}
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <MoneyText amount={item.expectedAmount} style={{ fontWeight: '600' }} />
          <View style={{ marginTop: 4 }}>
            <Badge label={DUE_LABEL[state]} tone={DUE_TONE[state]} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}
