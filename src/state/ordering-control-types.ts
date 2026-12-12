export type OrderingControl = {
  version: number;
  paused: boolean;
  timeZone: string;
  service: 'open' | 'outside_hours' | 'hours_unavailable';
  acceptingNewOrders: boolean;
};
