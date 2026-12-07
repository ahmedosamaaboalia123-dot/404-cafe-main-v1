import React, { useMemo } from "react";
import { getDeterministicColor, getInitials } from "../utils/avatarUtils";
import "./UserAvatar.css";

/**
 * UserAvatar - Sovereign Deterministic Avatar Component (HSB-S18 & ADR-08)
 * Generates an accessible, sharp 0px avatar with consistent color hashing.
 */
export function UserAvatar({
  name = "مستخدم النظام",
  id = "",
  role = "",
  size = 36,
  className = "",
  initialsClassName = ""
}) {
  const initials = useMemo(() => getInitials(name), [name]);
  const bgColor = useMemo(() => getDeterministicColor(id || name), [id, name]);

  const label = role ? `${name} (${role})` : name;

  return (
    <div
      className={`user-avatar ${className}`.trim()}
      style={{
        backgroundColor: bgColor,
        "--avatar-size": `${size}px`
      }}
      role="img"
      aria-label={label}
      title={label}
    >
      <span className={`user-avatar__initials ${initialsClassName}`.trim()} aria-hidden="true">
        {initials}
      </span>
    </div>
  );
}

export default UserAvatar;
