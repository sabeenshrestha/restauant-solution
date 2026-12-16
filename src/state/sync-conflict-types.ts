import type { syncModes, syncReasons } from './sync-conflict-reasons.mjs';

export type SyncMode = keyof typeof syncModes;
export type SyncReason = keyof typeof syncReasons;
export type SyncQuantities = Record<'awaitingDispatch' | 'sent' | 'preparing' | 'ready' | 'served' | 'cancelled', number>;
export type SyncConflict = {
  reporter?: string | null; id: string; review: string; state: 'open' | 'resolved'; outcome: string;
  reportedAt: string | null; role: string; kind: 'acknowledge' | 'start' | 'ready' | 'serve' | null; quantity: number;
  orderReference: string | null; table: string | null; floor: string | null; dish: string | null;
  observed: SyncQuantities | null; quantities: SyncQuantities | null; canCorrect: boolean;
  resolution: null | { mode: SyncMode; reason: SyncReason; at: string | null; auditRef: string | null; quantities: SyncQuantities | null };
};
export type SyncConflictPage = { reviewer: string | null; timeZone: string; rows: { id: string; outcome: string; at: string | null }[];
  next: string | null; selected: SyncConflict | null };
