import type { PaymentQuoteDto } from '@society/shared';
import { ActivityIndicator, View } from 'react-native';
import { Text } from './AppText';
import { formatInr } from '../utils/money';
import { colors, spacing } from './theme';
import { Card, ErrorText } from './ui';

/**
 * What paying costs: contribution + late penalty (₹ per member per day after the last date to pay). The numbers come from
 * the server (POST /payments/quote); the app never calculates money itself.
 */
export function QuoteCard({
  quote,
  loading,
  error,
}: {
  quote?: PaymentQuoteDto;
  loading?: boolean;
  error?: string | null;
}) {
  if (error) return <ErrorText>{error}</ErrorText>;
  if (loading || !quote) {
    return (
      <Card>
        <ActivityIndicator color={colors.primary} />
      </Card>
    );
  }
  const penalised = Number(quote.totalPenalty) > 0;
  return (
    <Card>
      {quote.items.length > 1
        ? quote.items.map((it) => (
            <View key={it.collectionId} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
              <Text style={{ color: colors.text, flexShrink: 1 }}>{it.member.name}</Text>
              <Text style={{ color: Number(it.penalty) > 0 ? colors.danger : colors.text }}>
                {formatInr(it.contribution)}
                {Number(it.penalty) > 0 ? ` + ${formatInr(it.penalty)}` : ''}
              </Text>
            </View>
          ))
        : null}
      <Line label="Contribution" value={formatInr(quote.totalContribution)} />
      {penalised ? (
        <Line
          label={
            quote.items.length === 1
              ? `Late penalty (${quote.items[0].daysLate} ${quote.items[0].daysLate === 1 ? 'day' : 'days'} × ${formatInr(quote.penaltyPerDay)})`
              : `Late penalty (${formatInr(quote.penaltyPerDay)} per member per day)`
          }
          value={formatInr(quote.totalPenalty)}
          tone="danger"
        />
      ) : (
        <Line label="Late penalty" value="None (paid on time)" />
      )}
      <View style={{ height: 1, backgroundColor: colors.border, marginVertical: spacing.sm }} />
      <Line label="Total to pay" value={formatInr(quote.total)} bold />
    </Card>
  );
}

function Line({ label, value, tone, bold }: { label: string; value: string; tone?: 'danger'; bold?: boolean }) {
  return (
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
      <Text style={{ color: tone === 'danger' ? colors.danger : colors.muted, flexShrink: 1 }}>{label}</Text>
      <Text style={{ color: tone === 'danger' ? colors.danger : colors.text, fontWeight: bold ? '700' : '500', fontSize: bold ? 17 : 14 }}>{value}</Text>
    </View>
  );
}
