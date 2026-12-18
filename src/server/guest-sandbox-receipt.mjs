import { createHash } from 'node:crypto';

export const isReceiptDevice = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
export const sandboxBillId = (token, key) => createHash('sha256').update(`s13:v1:${token}:${key}`).digest('hex');
export const receiptDeviceHash = value => createHash('sha256').update(`s15:v1:${value}`).digest('hex');
export const receiptCookieName = (token, key, secure) => `${secure ? '__Host-' : ''}s15-${sandboxBillId(token, key).slice(0, 24)}`;
export const hasReceiptDevice = (row, device) => Boolean(
  row?.receiptDeviceHash && isReceiptDevice(device) && row.receiptDeviceHash === receiptDeviceHash(device)
);

export function requestReceiptDevice(request, name) {
  const entry = request.headers.get('cookie')?.split(';').map(value => value.trim())
    .find(value => value.startsWith(`${name}=`));
  const device = entry?.slice(name.length + 1);
  return isReceiptDevice(device) ? device : undefined;
}

export async function readSandboxReceipt(db, token, attempt, device) {
  if (!isReceiptDevice(device)) return null;
  const row = await db.collection('guestCheckoutTests').findOne({
    _id: sandboxBillId(token, attempt), receiptDeviceHash: receiptDeviceHash(device),
  }, { projection: { reference: 1, table: 1, lines: 1, totalCents: 1, paidConfirmedAt: 1, receiptTimeZone: 1 } });
  if (!(row?.paidConfirmedAt instanceof Date) || !Number.isFinite(row.paidConfirmedAt.getTime())) return null;
  const { table, lines, totalCents, reference } = row;
  return { table: { venueName: table.venueName, floorName: table.floorName, tableLabel: table.tableLabel },
    lines: lines.map(({ id, name, choices, quantity, unitCents }) => ({ id, name, choices, quantity, unitCents })),
    totalCents, reference, paidAt: row.paidConfirmedAt.toISOString(), timeZone: row.receiptTimeZone ?? 'UTC' };
}
