/** A fresh Idempotency-Key (8-128 chars of [A-Za-z0-9_-]) for one user action. Reuse it only when retrying that same action. */
export function newIdempotencyKey(): string {
  const rand = () => Math.random().toString(36).slice(2, 10);
  return `${Date.now().toString(36)}-${rand()}-${rand()}`;
}
