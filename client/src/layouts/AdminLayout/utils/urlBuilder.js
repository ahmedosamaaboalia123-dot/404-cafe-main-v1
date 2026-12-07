/**
 * buildCanonicalAdminUrl - Deterministic Canonical URL Builder (HSB-S12)
 * Cleans path, enforces /admin base prefix, eliminates duplicate slashes.
 * Guarantees predictable navigation URLs and shields leaf components from ad-hoc string concatenation.
 */
export function buildCanonicalAdminUrl(path) {
  if (!path || typeof path !== 'string') return '#';
  const trimmed = path.trim();
  if (trimmed === '' || trimmed === '#') return '#';

  // 1. Collapse multiple consecutive slashes first
  let normalized = trimmed.replace(/\/+/g, '/');

  // 2. Ensure leading slash
  if (!normalized.startsWith('/')) {
    normalized = `/${normalized}`;
  }

  // 3. Enforce /admin prefix
  if (!normalized.startsWith('/admin')) {
    normalized = `/admin${normalized}`;
  }

  // 4. Strip trailing slash except if path is strictly "/admin"
  if (normalized.length > 6 && normalized.endsWith('/')) {
    normalized = normalized.slice(0, -1);
  }

  return normalized;
}

export default buildCanonicalAdminUrl;
