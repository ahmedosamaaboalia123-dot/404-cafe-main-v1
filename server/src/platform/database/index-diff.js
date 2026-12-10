const stable = (value) => JSON.stringify(value);

// Key ordering is significant for compound indexes, unlike field ordering in a filter.
function normalizeFilter(value) {
  if (Array.isArray(value)) return value.map(normalizeFilter);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, normalizeFilter(value[key])]));
  }
  return value;
}
function sameOptions(wanted, existing) {
  for (const key of ['unique', 'sparse']) {
    if (Boolean(wanted[key]) !== Boolean(existing[key])) return false;
  }
  if ((wanted.expireAfterSeconds ?? null) !== (existing.expireAfterSeconds ?? null)) return false;
  return stable(normalizeFilter(wanted.partialFilterExpression ?? null)) ===
    stable(normalizeFilter(existing.partialFilterExpression ?? null));
}
function sameKeys(wanted, existing) {
  return stable(wanted) === stable(existing);
}
export function calculateIndexDiff(manifest, existingByCollection) {
  const missing = [];
  const extra = [];
  const mismatched = [];
  const seen = new Set();
  for (const wanted of manifest) {
    const existing = existingByCollection[wanted.collection] ?? [];
    const options = wanted.options ?? {};
    const candidates = existing.filter((index) => sameKeys(wanted.keys, index.keys ?? index.key));
    const equivalent = candidates.find((index) => sameOptions(options, index) &&
      (!options.name || options.name === index.name));
    if (equivalent) {
      seen.add(equivalent);
      continue;
    }
    // A named partial index can coexist with a full index with identical keys.
    // Never silently match it to the full index or discard its explicit name.
    const sameName = options.name
      ? existing.find((index) => index.name === options.name)
      : candidates.find((index) => !seen.has(index) && !index.partialFilterExpression);
    const sameSpecOtherName = candidates.find((index) => sameOptions(options, index));
    const incompatible = sameName ?? sameSpecOtherName ??
      (!options.name ? candidates.find((index) => !seen.has(index)) : undefined);
    if (incompatible) {
      seen.add(incompatible);
      mismatched.push({ wanted, existing: incompatible });
    } else {
      missing.push(wanted);
    }
  }
  for (const [collection, indexes] of Object.entries(existingByCollection)) {
    for (const index of indexes) {
      if (index.name !== '_id_' && !seen.has(index)) {
        extra.push({ collection, keys: index.keys ?? index.key });
      }
    }
  }
  return { missing, extra, mismatched, ok: missing.length === 0 && mismatched.length === 0 };
}
