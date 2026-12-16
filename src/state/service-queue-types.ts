export const queueLifetime = 30_000;
export type ServiceStage = 'awaitingDispatch' | 'sent' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type ServiceRow = {
  ticketId: string; version: number; orderId: string; reference: string;
  destination: { id: string; floor: string; label: string; assignmentVersion: number } | null;
  stationId: string; station: string; stationAvailable: boolean; name: string; modifiers: string[]; note: string;
  quantities: Record<ServiceStage, number>; purchasedQty: number; paidAt: string; acknowledged: boolean; acknowledgedAt?: string; overdue: boolean;
  assignment?: 'unassigned' | 'assigned' | 'mine';
};
export const heartbeatInterval = 15_000;
export const heartbeatStaleAfter = 45_000;
export type ServiceStation = { id: string; name: string; lastSeenAt?: string | null };

export type ServiceQueue = {
  role: 'cook' | 'runner' | 'manager' | 'super_admin';
  acknowledgementWarningMinutes: 2 | 5;
  asOf: string; nextCursor?: string; truncated: boolean; stations: ServiceStation[]; rows: ServiceRow[];
};
export type ExpediterOrder = {
  reference: string; paidAt: string; asOf: string;
  destination: { floor: string; label: string } | null;
  rows: { id: string; stationId: string; station: string; name: string; quantities: Record<ServiceStage, number> }[];
};
export type ServiceAction = {
  actionId: string; ticketId: string; expectedVersion: number; quantity: number;
} & ({ kind: 'acknowledge' | 'start' | 'ready' } | { kind: 'serve'; tableId: string; assignmentVersion: number });
