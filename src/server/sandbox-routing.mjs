export const sandboxVenue = 'shrestha-family-test';
export const missingPilotRouting = row => Boolean(row.startedAt && !row.dispatchSnapshot && row.table?.venueId === sandboxVenue);
