export type LookupTable = { id: string; label: string; floor: string; retired: boolean };
export type LookupRound = {
  id: string; reference: string; roundNumber: number | null; state: 'paid' | 'uncertain' | 'failed' | 'closed';
  at: string | null; paidAt: string | null; table: { floor: string; label: string } | null;
  heldRefundDecisionId?: string;
  currency: 'AUD' | null; totalCents: number | null;
  breakdown: { subtotal: number; tax: number } | null;
  items: { slot: number; name: string; quantity: number; totalCents: number | null }[];
};
export type LookupFilters = { reference: string } | { table: string; from: string; to: string; offset?: number };
export type LookupResults = { timeZone: string; rows: LookupRound[]; nextOffset?: number; truncated: boolean };
export type LookupOptions = { timeZone: string; tables: LookupTable[]; truncated: boolean };
