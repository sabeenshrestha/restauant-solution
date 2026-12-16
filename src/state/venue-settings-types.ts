export const weekDays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export type ServiceWindow = { day: number; opensAt: string; closesAt: string };
export type VenueFloor = { id: string; name: string };
export type VenueTable = { id: string; floorId: string; label: string };
export type StationType = 'kitchen' | 'bar';
export type VenueStation = { id: string; name: string; type: StationType };
export type VenueSettingsInput = {
  name: string;
  timeZone: string;
  serviceHours: ServiceWindow[];
  floors: VenueFloor[];
  tables: VenueTable[];
  stations: VenueStation[];
  feedbackRecipient: string;
  acknowledgementWarningMinutes?: 2 | 5;
};
export type VenueSettings = VenueSettingsInput & { version: number };
