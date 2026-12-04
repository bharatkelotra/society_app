import type { Prisma } from '@prisma/client';
import type { CurrentUser } from '@society/shared';

/**
 * Payment claims that still wait for the Admin are not shown to other members (D-090). Everyone sees confirmed, rejected,
 * cancelled and reversed payments; a waiting claim is visible to the Admin, whoever submitted it, the member it is for, and
 * that member's master (and, for loans, the responsible master).
 */
export function claimVisibility(user: CurrentUser, kind: 'payment'): Prisma.PaymentWhereInput;
export function claimVisibility(user: CurrentUser, kind: 'loan'): Prisma.LoanPaymentWhereInput;
export function claimVisibility(user: CurrentUser, kind: 'payment' | 'loan'): Prisma.PaymentWhereInput | Prisma.LoanPaymentWhereInput {
  if (user.roles.includes('ADMIN')) return {};
  const me = user.memberId;
  const isMaster = user.roles.includes('MASTER_MEMBER') && !!me;
  if (kind === 'payment') {
    const or: Prisma.PaymentWhereInput[] = [{ status: { not: 'PENDING_APPROVAL' } }, { submittedBy: user.id }];
    if (me) or.push({ memberId: me });
    if (isMaster) or.push({ member: { masterMemberId: me } });
    return { OR: or };
  }
  const or: Prisma.LoanPaymentWhereInput[] = [{ status: { not: 'PENDING_APPROVAL' } }, { submittedBy: user.id }];
  if (me) or.push({ memberId: me });
  if (isMaster) or.push({ responsibleMasterId: me }, { loan: { beneficiary: { masterMemberId: me } } });
  return { OR: or };
}
