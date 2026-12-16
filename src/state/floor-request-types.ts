export type FloorRequestKind = 'water' | 'clearing' | 'other_help';

export type FloorRequest = {
  id: string;
  kind: FloorRequestKind;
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
