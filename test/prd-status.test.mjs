import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

function featureRows(file) {
  return readFileSync(new URL(file, import.meta.url), 'utf8')
    .split('\n')
    .filter(line => /^\| [A-Z]+-\d+\b/.test(line))
    .map(line => line.split('|').slice(1, -1).map(cell => cell.trim()));
}

test('PRD and delivery tracker agree on every active feature status', () => {
  const requirements = new Map(featureRows('../DOC/PRD.md').map(
    ([id, , , status]) => [id, status],
  ));
  assert.ok(requirements.size > 0, 'Expected PRD feature rows');
  const tracked = new Set();
  for (const [task, status] of featureRows('../PROJECT_PROGRESS.md')) {
    const [id] = task.split(' ');
    assert.ok(!tracked.has(id), `Duplicate tracker entry for ${id}`);
    tracked.add(id);
    assert.equal(status, requirements.get(id), `Status mismatch for ${id}`);
  }
  for (const [id, status] of requirements) {
    if (status !== 'Planned') assert.ok(tracked.has(id), `Missing tracker entry for ${id}`);
  }
});
