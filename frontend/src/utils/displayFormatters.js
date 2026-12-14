import { ROLES, ROLE_LABELS } from "../config/permissions.js";

export const titleCaseWords = (value = "") =>
  String(value)
    .toLowerCase()
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");

export const formatRoleLabel = (role = "") => {
  if (!role) return "";
  const rawRole = typeof role === "object" ? role.value || role.name || role.role || "" : role;
  const trimmed = String(rawRole).trim();
  if (!trimmed) return "";
  const normalizedKey = trimmed.toUpperCase().replace(/[\s-]+/g, "_");
  if (normalizedKey === ROLES.SUPER_ADMIN || normalizedKey === "SUPERADMIN") {
    return ROLE_LABELS[ROLES.SUPER_ADMIN];
  }
  if (normalizedKey === ROLES.WAREHOUSE || normalizedKey === "WAREHOUSE_MANAGER" || normalizedKey === "WAREHOUSE_ADMIN") {
    return ROLE_LABELS[ROLES.WAREHOUSE];
  }
  return ROLE_LABELS[normalizedKey] || ROLE_LABELS[trimmed] || titleCaseWords(trimmed.replaceAll("_", " "));
};

export const formatEnumLabel = (value = "") => {
  if (!value) return "";
  const strValue = String(value);
  if (strValue.startsWith("PENDING_")) {
    const rolePart = strValue.replace("PENDING_", "").replaceAll("_", " ");
    return `PENDING BY ${rolePart.toUpperCase()}`;
  }
  return titleCaseWords(strValue.replaceAll("_", " "));
};

const ROLE_VALUE_PATTERN = /^(SUPER_ADMIN|CASE_MANAGER|TEAM_LEAD|MANAGER|FINANCE_HEAD|WAREHOUSE|WAREHOUSE_MANAGER)$/;

export const formatRoleValuesDeep = (value) => {
  if (Array.isArray(value)) {
    return value.map(formatRoleValuesDeep);
  }

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, nestedValue]) => [
        key,
        /role/i.test(key) && typeof nestedValue === "string"
          ? formatRoleLabel(nestedValue)
          : formatRoleValuesDeep(nestedValue),
      ])
    );
  }

  if (typeof value === "string" && ROLE_VALUE_PATTERN.test(value)) {
    return formatRoleLabel(value);
  }

  return value;
};
