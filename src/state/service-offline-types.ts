import type { ServiceAction, ServiceQueue } from './service-queue-types';

export type OfflineRole = 'kitchen' | 'runner';
export type OfflineEdit = {
  body: ServiceAction; occurredAt: string; dependsOn?: string;
  reference: string; table: string; name: string;
  status: 'pending' | 'applied' | 'conflict' | 'blocked'; conflictId?: string;
};
export type OfflineState = {
  key: string; deviceId: string; snapshot: ServiceQueue | null; edits: OfflineEdit[]; limited: boolean;
  // Non-authenticating browser session change marker.
  cacheRevision?: string;
};
export type OfflineResult = { actionId: string; status: Exclude<OfflineEdit['status'], 'pending'>; ticketVersion?: number; conflictId?: string };
