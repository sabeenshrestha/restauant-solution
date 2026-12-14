export type FeedbackCase = {
  reference: string;
  category: string;
  state: string;
  receivedAt: string;
  emailState: string;
  message?: string;
  tableLabel?: string;
  orderReference?: string;
};
export type FeedbackInbox = { venueName: string; hasMore: boolean; nextCursor?: string | null; previewSend?: boolean; cases: FeedbackCase[] };
