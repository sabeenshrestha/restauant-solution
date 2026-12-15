export type FloorRequest = {
  id: string;
  tableLabel: string;
  floorName: string;
  createdAt: string;
  state: 'open' | 'claimed';
  mine: boolean;
};

export type FloorRequests = {
  open: number;
  claimed: number;
  canManage: boolean;
  rows: FloorRequest[];
};
