// Pure machine color-coding logic for hw-sidebar (no gpui-* or herdr imports).

export const MACHINE_COLORS_KEY = "hw.machineColors";

/**
 * Curated light/dark-safe high-contrast machine color palette,
 * intentionally distinct from pure signal red (blocked) and traffic-light green (done).
 */
export const MACHINE_PALETTE = [
  { id: "blue", label: "Blau", hex: "#3b82f6" },
  { id: "teal", label: "Petrol", hex: "#0d9488" },
  { id: "violet", label: "Violett", hex: "#8b5cf6" },
  { id: "copper", label: "Kupfer", hex: "#d97706" },
  { id: "rose", label: "Beere", hex: "#db2777" },
  { id: "sky", label: "Himmel", hex: "#0284c7" },
  { id: "indigo", label: "Indigo", hex: "#6366f1" },
  { id: "slate", label: "Schiefer", hex: "#64748b" },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;
const PALETTE_BY_ID = new Map(MACHINE_PALETTE.map((entry) => [entry.id, entry.hex]));

export function normalizeMachineKey(machine) {
  return typeof machine === "string" && machine.length > 0 ? machine : "local";
}

export function isMachineColorsEnabled(options) {
  return options?.machine_colors !== false;
}

function hashString(input) {
  let hash = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function defaultMachineColor(machine) {
  const key = normalizeMachineKey(machine);
  if (key === "local") return MACHINE_PALETTE[0].hex;
  const idx = 1 + (hashString(key) % Math.max(1, MACHINE_PALETTE.length - 1));
  return MACHINE_PALETTE[idx].hex;
}

function resolveColorValue(raw, themeColors) {
  if (typeof raw !== "string" || raw.length === 0) return null;
  if (HEX_COLOR.test(raw)) return raw;
  if (PALETTE_BY_ID.has(raw)) return PALETTE_BY_ID.get(raw);
  const fromTheme = themeColors?.[raw];
  if (typeof fromTheme === "string" && HEX_COLOR.test(fromTheme)) return fromTheme;
  return null;
}

export function resolveMachineColor(
  machine,
  customColors = {},
  { enabled = true, themeColors = {} } = {},
) {
  if (!enabled) return null;
  const key = normalizeMachineKey(machine);
  const custom =
    customColors && typeof customColors === "object" && !Array.isArray(customColors)
      ? resolveColorValue(customColors[key], themeColors)
      : null;
  return custom ?? defaultMachineColor(key);
}

export function setMachineColor(customColors, machine, color) {
  const key = normalizeMachineKey(machine);
  const next =
    customColors && typeof customColors === "object" && !Array.isArray(customColors)
      ? { ...customColors }
      : {};
  if (color === null || color === undefined || color === "") {
    delete next[key];
    return next;
  }
  next[key] = color;
  return next;
}
