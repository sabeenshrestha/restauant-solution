import { createHash } from 'node:crypto';

export function staffScope({ issuer, subject }, venue) {
  return createHash('sha256').update(JSON.stringify([issuer, subject, venue])).digest('hex');
}
