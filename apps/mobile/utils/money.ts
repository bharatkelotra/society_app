/**
 * Money is a decimal STRING end to end (no floating point). This only formats it for display
 * with Indian digit grouping (12,34,567.50) and the rupee sign.
 */
export function formatInr(amount: string | null | undefined): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const negative = amount.startsWith('-');
  const [intRaw, fracRaw = ''] = amount.replace('-', '').split('.');
  const int = intRaw.replace(/^0+(?=\d)/, '') || '0';
  const frac = (fracRaw + '00').slice(0, 2);
  const last3 = int.slice(-3);
  const rest = int.slice(0, -3);
  const grouped = rest ? `${rest.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${last3}` : last3;
  return `${negative ? '-' : ''}₹${grouped}.${frac}`;
}
