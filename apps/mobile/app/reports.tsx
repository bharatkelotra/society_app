import { Stack } from 'expo-router';
import { t as tr } from '../i18n';
import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, View } from 'react-native';
import { Text } from '../components/AppText';
import { colors, spacing } from '../components/theme';
import { Card, Chip, EmptyState, ErrorText, Input } from '../components/ui';
import { ReportKind, useReport } from '../services/api/reports';
import { useAuth } from '../store/auth';
import { formatDate, todayYmd } from '../utils/dates';
import { formatInr } from '../utils/money';
import { formatMonth } from '../utils/collections';

const KINDS: { key: ReportKind; label: string; needs?: 'month' | 'year'; adminOnly?: boolean }[] = [
  { key: 'monthly', label: 'Monthly money', needs: 'month', adminOnly: true },
  { key: 'annual', label: 'Annual', needs: 'year', adminOnly: true },
  { key: 'members', label: 'Members', needs: 'month', adminOnly: true },
  { key: 'loans', label: 'Loan register', adminOnly: true },
  { key: 'emi', label: 'Loan payments', needs: 'month', adminOnly: true },
  { key: 'masters', label: 'Master liability' },
];

/** Reports hub: pick a report, set the month or year, read it as cards. */
export default function Reports() {
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const kinds = KINDS; // every report is open to every member (D-089)
  void isAdmin;
  const [kind, setKind] = useState<ReportKind>(kinds[0].key);
  const [month, setMonth] = useState(todayYmd().slice(0, 7));
  const [year, setYear] = useState(todayYmd().slice(0, 4));
  const def = kinds.find((k) => k.key === kind)!;
  const params = { month: def.needs === 'month' && /^\d{4}-\d{2}$/.test(month) ? month : undefined, year: def.needs === 'year' && /^\d{4}$/.test(year) ? year : undefined };
  const ready = def.needs === 'month' ? !!params.month : def.needs === 'year' ? !!params.year : true;
  const query = useReport(kind, params, ready);
  const t = query.data;

  const show = (kindOf: string, v: string | number | null) => {
    if (v === null || v === '') return '—';
    if (kindOf === 'money') return formatInr(String(v));
    if (kindOf === 'date') return formatDate(String(v));
    return String(v);
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      keyboardShouldPersistTaps="handled"
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: tr('Reports') }} />
      {kinds.length > 1 ? (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: spacing.md }}>
          {kinds.map((k) => (
            <Chip key={k.key} label={k.label} selected={kind === k.key} onPress={() => setKind(k.key)} />
          ))}
        </ScrollView>
      ) : null}
      {def.needs === 'month' ? <Input label="Month (YYYY-MM)" autoCapitalize="none" value={month} onChangeText={setMonth} /> : null}
      {def.needs === 'year' ? <Input label="Year (YYYY)" keyboardType="number-pad" maxLength={4} value={year} onChangeText={setYear} /> : null}

      {query.isLoading ? <ActivityIndicator color={colors.primary} /> : null}
      {query.isError ? <ErrorText>{(query.error as Error).message}</ErrorText> : null}
      {t ? (
        <>
          <Text style={{ fontSize: 18, fontWeight: '700', color: colors.text }}>{t.title}</Text>
          <Text style={{ color: colors.muted, marginBottom: spacing.md }}>{t.subtitle && /^\d{4}-\d{2}$/.test(t.subtitle) ? formatMonth(`${t.subtitle}-01`) : t.subtitle}</Text>
          {t.rows.length === 0 ? <EmptyState title="Nothing to show" /> : null}
          {t.columns.length <= 3 && t.rows.length > 0 ? (
            <Card>
              {t.rows.map((r, i) => {
                const first = t.columns[0];
                const last = i === t.rows.length - 1;
                return (
                  <View key={i} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 5 }}>
                    <Text style={{ color: colors.text, flexShrink: 1, paddingRight: spacing.sm, fontWeight: i === 0 || last ? '700' : '400' }}>{show(first.kind, r[first.key])}</Text>
                    <Text style={{ fontWeight: i === 0 || last ? '700' : '500', color: colors.text }}>
                      {t.columns.slice(1).filter((c) => r[c.key] !== null).map((c, j) => (
                        <Text key={c.key} style={{ color: c.key.includes('out') ? colors.danger : colors.text }}>
                          {j > 0 ? '  ' : ''}
                          {c.key.includes('out') ? '−' : ''}
                          {show(c.kind, r[c.key])}
                        </Text>
                      ))}
                    </Text>
                  </View>
                );
              })}
            </Card>
          ) : null}
          {t.columns.length > 3 ? t.rows.map((r, i) => (
            <Card key={i}>
              <Text style={{ fontWeight: '700', color: colors.text, marginBottom: spacing.xs }}>{show(t.columns[0].kind, r[t.columns[0].key])}</Text>
              {t.columns.slice(1).map((c) => (
                <View key={c.key} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
                  <Text style={{ color: colors.muted, flexShrink: 1, paddingRight: spacing.sm }}>{c.label}</Text>
                  <Text style={{ color: colors.text, fontWeight: '500' }}>{show(c.kind, r[c.key])}</Text>
                </View>
              ))}
            </Card>
          )) : null}
          {t.totals ? (
            <Card style={{ borderColor: colors.primary }}>
              <Text style={{ fontWeight: '700', color: colors.text, marginBottom: spacing.xs }}>Total</Text>
              {t.columns.slice(1).filter((c) => t.totals![c.key] !== null).map((c) => (
                <View key={c.key} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 2 }}>
                  <Text style={{ color: colors.muted, flexShrink: 1, paddingRight: spacing.sm }}>{c.label}</Text>
                  <Text style={{ color: colors.text, fontWeight: '700' }}>{show(c.kind, t.totals![c.key])}</Text>
                </View>
              ))}
            </Card>
          ) : null}
        </>
      ) : null}
    </ScrollView>
  );
}
