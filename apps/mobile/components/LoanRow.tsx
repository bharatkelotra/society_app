import type { LoanDto } from '@society/shared';
import { Pressable, View } from 'react-native';
import { Text } from './AppText';
import { LOAN_STATUS_LABEL, LOAN_STATUS_TONE } from '../utils/loans';
import { colors, spacing } from './theme';
import { Badge, MoneyText } from './ui';

export function LoanRow({ loan, onPress }: { loan: LoanDto; onPress?: () => void }) {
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
        <View style={{ flexShrink: 1, flexGrow: 1 }}>
          <Text style={{ fontSize: 16, fontWeight: '600', color: colors.text }}>{loan.beneficiary.name}</Text>
          <Text style={{ color: colors.muted, marginTop: 2 }}>
            {loan.loanNumber} · min ₹{loan.emiAmount} / month + {loan.interestRateMonthly}% interest
          </Text>
        </View>
        <View style={{ alignItems: 'flex-end' }}>
          <MoneyText amount={loan.principalAmount} style={{ fontWeight: '600' }} />
          <View style={{ marginTop: 4 }}>
            <Badge label={LOAN_STATUS_LABEL[loan.status]} tone={LOAN_STATUS_TONE[loan.status]} />
          </View>
        </View>
      </View>
    </Pressable>
  );
}
