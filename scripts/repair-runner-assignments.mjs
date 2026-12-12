import { staffDatabase } from '../src/server/staff-db.mjs';
import { repairRunnerAssignments } from '../src/server/runner-assignments.mjs';

const args = process.argv.slice(2);
if (args.length && (args.length !== 1 || args[0] !== '--apply'))
  throw new Error('Use --apply to commit repairs, or omit it for a read-only scan.');

const db = await staffDatabase();
try {
  const apply = args.length === 1;
  console.log(apply ? 'Repair' : 'Preview', await repairRunnerAssignments(db, apply));
} finally {
  await db.client.close();
}
