/** A colour per theme: `light` is the deeper one, for light glass. */
export interface Accent {
  dark: string;
  light: string;
}

/**
 * The colours cards are told apart by: a dot, a tint, an icon on hover. Never
 * text, which is the same everywhere (see the tokens in globals.css). All of
 * them are quiet, as if mixed from the same few pigments, so that no card
 * shouts over the next. Each holds 3:1 on its theme's glass.
 */
export const accents = {
  ink: { dark: "#a9c0ea", light: "#2a4a8c" },
  dusk: { dark: "#b9bfe6", light: "#434a85" },
  lake: { dark: "#9fc9da", light: "#22596f" },
  spruce: { dark: "#a0cfc3", light: "#235e54" },
  moss: { dark: "#b3d0a6", light: "#435f34" },
  heather: { dark: "#cbb8dc", light: "#62477f" },
  clay: { dark: "#ebbd9b", light: "#87492a" },
} as const satisfies Record<string, Accent>;
