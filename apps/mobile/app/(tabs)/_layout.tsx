import { Tabs } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../../components/theme';
import { t } from '../../i18n';
import { useUnreadCount } from '../../services/api/receipts';
import { useAuth } from '../../store/auth';
import { TabName, visibleTabs } from '../../utils/tabs';

const TITLES: Record<TabName, string> = {
  index: 'Dashboard',
  members: 'Members',
  collections: 'Collections',
  loans: 'Loans',
  more: 'More',
};

const ICONS: Record<TabName, { on: keyof typeof Ionicons.glyphMap; off: keyof typeof Ionicons.glyphMap }> = {
  index: { on: 'home', off: 'home-outline' },
  members: { on: 'people', off: 'people-outline' },
  collections: { on: 'wallet', off: 'wallet-outline' },
  loans: { on: 'cash', off: 'cash-outline' },
  more: { on: 'menu', off: 'menu-outline' },
};

export default function TabsLayout() {
  const { user } = useAuth();
  const allowed = visibleTabs(user?.roles ?? []);
  const unread = useUnreadCount().data?.unread ?? 0;
  return (
    <Tabs
      screenOptions={{
        tabBarActiveTintColor: colors.primary,
        headerStyle: { backgroundColor: colors.card },
        headerTitleStyle: { color: colors.text },
      }}
    >
      {(Object.keys(TITLES) as TabName[]).map((name) => (
        <Tabs.Screen
          key={name}
          name={name}
          options={{
            title: t(TITLES[name]),
            href: allowed.has(name) ? undefined : null,
            tabBarBadge: name === 'more' && unread > 0 ? unread : undefined,
            tabBarIcon: ({ focused, color, size }) => (
              <Ionicons name={focused ? ICONS[name].on : ICONS[name].off} size={size} color={color as string} />
            ),
          }}
        />
      ))}
    </Tabs>
  );
}
