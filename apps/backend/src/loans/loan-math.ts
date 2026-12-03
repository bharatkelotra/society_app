import { Prisma } from '@prisma/client';

/** Months needed when only the minimum EMI is paid: ceil(principal / EMI). */
export const installmentsFor = (principal: Prisma.Decimal, emi: Prisma.Decimal): number => principal.div(emi).ceil().toNumber();

/** Interest for one month = outstanding principal x monthly rate %, rounded half-up to paise (D-059). */
export const monthlyInterest = (outstanding: Prisma.Decimal, ratePercent: Prisma.Decimal): Prisma.Decimal =>
  outstanding.mul(ratePercent).div(100).toDecimalPlaces(2, Prisma.Decimal.ROUND_HALF_UP);
