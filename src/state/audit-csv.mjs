const cell = value => {
  let text = String(value ?? '');
  // Neutralise spreadsheet formulas, including control/space-prefixed ones.
  if (/^[\s\uFEFF]*[=+@-]|^[\t\r\n]/u.test(text)) text = `'${text}`;
  return `"${text.replaceAll('"', '""')}"`;
};

/** @param {import('./venue-audit-types').AuditEvent[]} events @param {string} zone */
export function auditCsv(events, zone) {
  const time = new Intl.DateTimeFormat('en-AU', {
    dateStyle: 'medium', timeStyle: 'long', timeZone: zone,
  });
  const header = ['Timestamp (UTC)', 'Venue-local timestamp', 'Venue time zone', 'Action', 'Staff',
    'Role at event', 'Staff entry', 'Change', 'Before', 'After'];
  const lines = events.flatMap(event => {
    const row = [event.at, time.format(new Date(event.at)), zone, event.action, event.actor,
      event.role, event.target];
    return (event.changes.length ? event.changes : [{ label: '', before: '', after: '' }])
      .map(change => [...row, change.label, change.before, change.after]);
  });
  return `\uFEFF${[header, ...lines].map(row => row.map(cell).join(',')).join('\r\n')}\r\n`;
}
