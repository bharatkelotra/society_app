import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, RefreshControl, ScrollView, Text } from 'react-native';
import { colors, spacing } from '../../components/theme';
import { Badge, Button, Card, EmptyState, ErrorText, Row } from '../../components/ui';
import { ApiError } from '../../services/api/client';
import { useMember, useSetMemberStatus } from '../../services/api/members';
import { useAuth } from '../../store/auth';
import { formatDate } from '../../utils/dates';

export default function MemberDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useAuth();
  const isAdmin = user?.roles.includes('ADMIN') ?? false;
  const query = useMember(id);
  const setStatus = useSetMemberStatus(id);
  const [error, setError] = useState<string | null>(null);

  if (query.isLoading) return <ActivityIndicator style={{ marginTop: 40 }} color={colors.primary} />;
  if (query.isError || !query.data) {
    return <EmptyState title="Member not found" hint="It may not exist or you may not have access to it." />;
  }
  const m = query.data;

  const toggleStatus = () => {
    const next = m.status === 'ACTIVE' ? 'INACTIVE' : 'ACTIVE';
    Alert.alert(
      next === 'INACTIVE' ? 'Deactivate member?' : 'Activate member?',
      next === 'INACTIVE' ? 'They will no longer be able to sign in. Their history is kept.' : 'The member becomes active again. Their login (if any) stays disabled until you re-enable it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: next === 'INACTIVE' ? 'Deactivate' : 'Activate',
          style: next === 'INACTIVE' ? 'destructive' : 'default',
          onPress: async () => {
            setError(null);
            try {
              await setStatus.mutateAsync(next);
            } catch (e) {
              setError(e instanceof ApiError ? e.message : 'Could not update the status.');
            }
          },
        },
      ],
    );
  };

  return (
    <ScrollView
      style={{ backgroundColor: colors.bg }}
      contentContainerStyle={{ padding: spacing.lg }}
      refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
    >
      <Stack.Screen options={{ title: m.name }} />
      <Card>
        <Text style={{ fontSize: 20, fontWeight: '700', color: colors.text }}>
          {m.name}
          {m.status === 'INACTIVE' ? <Badge label="INACTIVE" tone="danger" /> : null}
        </Text>
        <Row label="Member code" value={m.memberCode} />
        <Row label="Mobile" value={m.mobileNumber} />
        <Row label="Joined" value={formatDate(m.joiningDate)} />
        <Row label="Master member" value={m.master ? `${m.master.name} (${m.master.memberCode})` : 'None'} />
        <Row label="Can act as master" value={m.isMaster ? 'Yes' : 'No'} />
        <Row label="App login" value={m.hasLogin ? 'Yes' : 'No'} />
      </Card>

      {isAdmin ? (
        <Card>
          <ErrorText>{error}</ErrorText>
          <Button title="Edit details" variant="secondary" onPress={() => router.push({ pathname: '/member/form', params: { id: m.id } })} />
          <Text style={{ height: spacing.sm }} />
          <Button title="Change master" variant="secondary" onPress={() => router.push({ pathname: '/member/assign-master', params: { id: m.id } })} />
          {!m.hasLogin && m.status === 'ACTIVE' ? (
            <>
              <Text style={{ height: spacing.sm }} />
              <Button title="Create app login" variant="secondary" onPress={() => router.push({ pathname: '/member/create-login', params: { id: m.id } })} />
            </>
          ) : null}
          <Text style={{ height: spacing.sm }} />
          <Button
            title={m.status === 'ACTIVE' ? 'Deactivate member' : 'Activate member'}
            variant={m.status === 'ACTIVE' ? 'danger' : 'primary'}
            onPress={toggleStatus}
            loading={setStatus.isPending}
          />
        </Card>
      ) : null}

      <Card>
        <Text style={{ fontWeight: '600', color: colors.text, marginBottom: spacing.sm }}>Master history</Text>
        {m.relationships.length === 0 ? (
          <Text style={{ color: colors.muted }}>No master has been assigned yet.</Text>
        ) : (
          m.relationships.map((r) => (
            <Row
              key={r.id}
              label={`${formatDate(r.effectiveFrom)} → ${r.effectiveTo ? formatDate(r.effectiveTo) : 'now'}`}
              value={`${r.master.name} (${r.master.memberCode})`}
            />
          ))
        )}
      </Card>

      <Card>
        <Text style={{ color: colors.muted }}>Contributions, loans and payments appear here from Phases 3–5.</Text>
      </Card>
    </ScrollView>
  );
}
