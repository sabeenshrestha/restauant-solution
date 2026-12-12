// Capture the location at the time of the event, not from the current layout.
export function tableAuditLocation(venue, table) {
  const index = Array.isArray(venue.floors) ? venue.floors.findIndex(floor => floor.id === table.floorId) : -1;
  return {
    tableLabel: table.label,
    ...(index >= 0 && { tableFloorName: venue.floors[index].name, tableFloorNumber: index + 1 }),
  };
}
