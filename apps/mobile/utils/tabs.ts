import type { RoleCode } from '@society/shared';

export type TabName = 'index' | 'members' | 'collections' | 'loans' | 'more';

/**
 * Which bottom tabs each role sees (specs/05-mobile-app.md §1). This is UX only; the backend enforces access.
 * A user with several roles gets the union.
 */
const TABS_BY_ROLE: Record<RoleCode, TabName[]> = {
  ADMIN: ['index', 'members', 'collections', 'loans', 'more'],
  MASTER_MEMBER: ['index', 'members', 'collections', 'loans', 'more'],
  GENERAL_MEMBER: ['index', 'members', 'collections', 'loans', 'more'], // every member may view everything (D-089)
};

export function visibleTabs(roles: RoleCode[]): Set<TabName> {
  return new Set(roles.flatMap((r) => TABS_BY_ROLE[r] ?? []));
}
