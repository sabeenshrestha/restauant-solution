export const closeReasons = Object.freeze({
  satisfied: 'Guest satisfied after table visit',
  duplicate: 'Duplicate request',
  comp: 'Resolved via table comp / voucher',
  other: 'Other manager resolution',
});
export const refundStates = Object.freeze({
  awaiting_decision: 'Open Decision',
  pending: 'Pending • Processing',
  completed: 'Completed',
  follow_up: 'Failed • Follow-Up Needed',
  closed: 'Already Acted On',
});
