// The caller supplies public field names only. Never forward arbitrary sort keys to MongoDB.
export function listPage(params, { fields = {}, sort, max = 100, invalid }) {
  const values = {};
  const allowed = new Set(['limit', 'offset', 'sort', ...Object.keys(fields)]);
  for (const [key, value] of params) {
    if (!allowed.delete(key) || !value) throw invalid();
    if (Object.hasOwn(fields, key) && !fields[key].includes(value)) throw invalid();
    values[key] = value;
  }
  const { limit = String(max), offset = '0', sort: order = sort, ...filters } = values;
  if (!/^[1-9]\d{0,2}$/.test(limit) || Number(limit) > max || !/^(0|[1-9]\d{0,6})$/.test(offset) ||
      (order !== sort && order !== '-' + sort)) throw invalid();
  return { filters, limit: Number(limit), offset: Number(offset), direction: order === sort ? 1 : -1 };
}
