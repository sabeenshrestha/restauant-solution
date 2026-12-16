export const syncReasons = Object.freeze({
  duplicate: 'Duplicate offline tap',
  delivered: 'Portion actually delivered',
  remake: 'Kitchen remake issued',
  verified: 'Verified server state',
});
export const syncModes = Object.freeze({
  retain: 'Retained current server state',
  correct: 'Recorded confirmed delivery',
});
