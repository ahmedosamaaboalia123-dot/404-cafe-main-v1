export const AVATAR_PALETTE = Object.freeze([
  "#b45309", // deep amber
  "#0f766e", // deep teal
  "#0369a1", // deep sky
  "#4338ca", // deep indigo
  "#6d28d9", // deep purple
  "#a21caf", // deep fuchsia
  "#be123c", // deep rose
  "#c2410c", // deep orange
  "#047857", // deep emerald
  "#374151", // slate gray
]);

/**
 * getDeterministicColor - Derives a stable color from an id or name string
 */
export function getDeterministicColor(seed) {
  if (!seed) return AVATAR_PALETTE[0];
  const str = String(seed);
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  const index = Math.abs(hash) % AVATAR_PALETTE.length;
  return AVATAR_PALETTE[index];
}

/**
 * getInitials - Extracts clean 1-2 character initials from Arabic or Latin names
 */
export function getInitials(name) {
  if (!name || typeof name !== "string") return "م";
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "م";
  if (parts.length === 1) {
    return parts[0].slice(0, 2);
  }
  return parts[0].charAt(0) + parts[1].charAt(0);
}

export default {
  AVATAR_PALETTE,
  getDeterministicColor,
  getInitials,
};
