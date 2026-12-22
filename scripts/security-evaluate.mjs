// Read one normalized application event per line from a trusted, durable log export.
// No network, provider, database or alert destination access.
import { createInterface } from 'node:readline';
import { evaluateSecurityEvents } from '../src/server/security-monitor.mjs';

const records = [];
try {
  for await (const line of createInterface({ input: process.stdin, crlfDelay: Infinity })) {
    if (records.length >= 100_000 || line.length > 16_384) throw new Error('Export exceeds evaluator input bounds');
    records.push(line);
  }
  const result = evaluateSecurityEvents(records, { requireQueueHeartbeat: process.argv.includes('--require-queue-heartbeat') });
  process.stdout.write(JSON.stringify(result) + '\n');
  if (result.incidents.length) process.exitCode = 2;
} catch {
  // No raw export line or parsing detail in stderr.
  process.stderr.write('Security evaluation unavailable: check collector export and bounds.\n');
  process.exitCode = 1;
}
