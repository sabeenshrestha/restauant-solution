export type FeedbackCase = {
  reference: string;
  category: string;
  state: string;
  receivedAt: string;
  emailState: string;
  assignee?: string;
  assigneeId?: string;
  assigneeVersion?: number;
  caseVersion?: number;
  resolvedAt?: string;
  resolvedBy?: string;
  message?: string;
  tableLabel?: string;
  orderReference?: string;
  contactAvailable?: boolean;
  latestFollowUp?: { outcome: FeedbackFollowUpOutcome; at: string };
};
export type FeedbackAssignee = { id: string; version: number; name: string; role: string };
export type FeedbackStateFilter = 'new' | 'assigned' | 'closing' | 'resolved';
export type FeedbackInbox = { venueName: string; timeZone?: string; closureEnabled?: boolean; assignees?: FeedbackAssignee[]; hasMore: boolean; nextCursor?: string | null; previewSend?: boolean; cases: FeedbackCase[] };

export type FeedbackFollowUpOutcome = 'attempted' | 'contacted' | 'not_needed';

export type FeedbackCaseUpdate = { kind: 'assign'; assigneeId: string | null; assigneeVersion: number | null }
  | { kind: 'close'; summary: string; confirmed: true } | { kind: 'resume' }
  | { kind: 'follow_up'; outcome: FeedbackFollowUpOutcome };
