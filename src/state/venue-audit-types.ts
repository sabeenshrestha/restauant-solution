export type AuditCategory = '' | 'settings' | 'staff' | 'qr' | 'menu' | 'ordering' | 'assignments' | 'orders' | 'cancellations' | 'refunds';
export type AuditEvent = {
  id: string; at: string; action: string; actor: string; role: string; target?: string;
  changes: { label: string; before?: string; after: string }[];
};
export type AuditPage = { timeZone: string; nextCursor: string | null; events: AuditEvent[] };

export type AuditFilters = { search?: string; from?: string; to?: string };
