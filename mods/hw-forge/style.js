// Style tokens shared by every hw-* mod (ADR 0004).
// Source of truth: style/tokens.js — run scripts/sync-style.sh after editing;
// mods/hw-*/style.js copies are overwritten and checked byte-for-byte.

export const TYPE = Object.freeze({
  caption: Object.freeze({ size: 11, line: 16 }),
  meta: Object.freeze({ size: 12, line: 16 }),
  body: Object.freeze({ size: 13, line: 20 }),
  title: Object.freeze({ size: 14, line: 20 }),
  heading: Object.freeze({ size: 16, line: 24 }),
});

export const ICON = Object.freeze({ sm: 14, md: 16, lg: 18 });

export const DOT = Object.freeze({ sm: 6, md: 8 });

export const ROW = Object.freeze({ xs: 20, sm: 24, md: 28, lg: 32, xl: 40 });

export const SPACE = Object.freeze({ xxs: 2, xs: 4, sm: 6, md: 8, lg: 12, xl: 16, xxl: 24 });

export const RADIUS = Object.freeze({ sm: 4, md: 6, lg: 8 });

export const HIT = ROW.sm;

export const FONT = Object.freeze({ mono: "Geist Mono" });

/** Icon size that belongs next to text of the given TYPE step. */
export function iconFor(step) {
  return step === "caption" || step === "meta" ? ICON.sm : ICON.md;
}

/**
 * Element transform for `.map(text("meta"))`. GPUI reads a bare line-height
 * number as a multiplier, so the pixel value is passed as a length string.
 */
export function text(step) {
  const spec = TYPE[step];
  if (!spec) throw new Error(`unknown TYPE step: ${step}`);
  return (el) => el.text_size(spec.size).line_height(`${spec.line}px`);
}
