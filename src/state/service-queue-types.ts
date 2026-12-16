export const queueLifetime = 30_000;
export type ServiceStage = 'awaitingDispatch' | 'sent' | 'preparing' | 'ready' | 'served' | 'cancelled';
export type ServiceRow = {
  ticketId: string; ticketNumber?: number; version: number; orderId: string; reference: string;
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

export type TransferLocation = { id: string; floor: string; label: string };
export type TransferOrder = {
  orderId: string; reference: string; version: number; settingsVersion: number;
  original: Omit<TransferLocation, 'id'> | null; current: TransferLocation; destinations: TransferLocation[];
  otherReferences: string[]; moreOrders: boolean;
  items: { id: string; name: string; station: string; remaining: number }[];
};
export type TransferInput = { from: string; to: string; version: number; settingsVersion: number };
export type TransferResult = { reference: string; from: TransferLocation; to: TransferLocation; at: string };

export type CancellationStage = Exclude<ServiceStage, 'served' | 'cancelled'>;
export type CancellationReason = 'guest' | 'stock' | 'dietary' | 'delay' | 'other';
export type CancellationTicket = {
  id: string; version: number; lineId: string; purchased: number; name: string; deal: string | null;
  station: string; quantities: Record<ServiceStage, number>; unitCents: number | null;
};
export type CancellationOrder = {
  orderId: string; reference: string; table: string; floor: string; items: CancellationTicket[];
};
export type CancellationInput = {
  ticketId: string; expectedVersion: number; sourceStage: CancellationStage;
  quantity: number; reason: CancellationReason; note?: string;
};
export type CancellationResult = {
  cancellationId: string; version: number; quantity: number; suggestedCents: number | null;
  ticketId: string; refundState: 'awaiting_decision'; replayed: boolean;
};
