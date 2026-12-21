export type RefundState = 'awaiting_decision' | 'pending' | 'completed' | 'follow_up' | 'closed';
export type RefundCloseReason = 'satisfied' | 'duplicate' | 'comp' | 'other';
export type RefundDecision = {
  id: string; version: number; reference: string; table: string; state: RefundState; createdAt: string | null;
  suggestedCents: number | null; paidCents: number | null; remainingCents: number | null;
  routingHeld?: boolean; approvedCents: number | null; maximumCents: number;
};
export type RefundDetail = RefundDecision & {
  item: string | null; cancelled: number; served: number; actedAt: string | null; actor: string | null;
  closeReason: string | null; simulated: boolean; sandbox?: boolean; canCheck: boolean;
  history: { id: string; state: RefundState; at: string | null; cents: number | null; simulated: boolean; sandbox?: boolean }[];
};
export type RefundLedger = {
  simulated: boolean; sandbox?: boolean; counts: Partial<Record<RefundState, number>>; rows: RefundDecision[];
  detail: RefundDetail | null; nextCursor: string | null;
};
export type RefundAction = { version: number } & (
  { action: 'confirm'; amountCents: number } | { action: 'close'; reason: RefundCloseReason } | { action: 'check' }
);
