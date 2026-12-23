// The caller supplies public field names only. Never forward arbitrary sort keys to MongoDB.
export function listPage(params, { fields = {}, sort, max = 100, invalid }) {
  const allowed = new Set(['limit', 'offset', 'sort', ...Object.keys(fields)]);
  for (const [key, value] of params) {
    if (!allowed.delete(key) || !value) throw invalid();
  }
  const limit = params.get('limit') ?? String(max);
  const offset = params.get('offset') ?? '0';
  const order = params.get('sort') ?? sort;
  // Only the server-defined schema supplies property names in the database filter.
  const filters = {};
  for (const [field, choices] of Object.entries(fields)) {
    const value = params.get(field);
    if (value === null) continue;
    if (!choices.includes(value)) throw invalid();
    filters[field] = value;
  }
  if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > max || !/^(0|[1-9]\d{0,6})$/.test(offset) ||
      (order !== sort && order !== '-' + sort)) throw invalid();
  return { filters, limit: Number(limit), offset: Number(offset), direction: order === sort ? 1 : -1 };
}
