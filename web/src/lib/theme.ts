// Chart colours for the light design (white cards on a soft lavender-grey page), from Spinny's public site palette
// (red #ED264F, deep purple #2E054E). Spinny = red, Cars24 = neutral teal on every chart (no Cars24 branding).
export const C = {
  ink: "#f6f4f9", panel: "#ffffff", line: "#ddd6e6", grid: "#efecf3", text: "#22153a", muted: "#5a5170",
  gold: "#c8173f", own: "#ed264f", comp: "#2a7f8f", good: "#23804f", warn: "#9a6210", bad: "#b3261e", navy: "#2e054e",
};
export const platformColor = (p: string) => (p === "Cars24" ? C.comp : C.own);

// Sequential single-hue ramps for a light surface: pale (low) -> deep (high)
export const RAMP_OWN: [number, string][] = [
  [0, "#fde9ee"], [0.25, "#f9b5c4"], [0.5, "#f2708c"], [0.75, "#d81f48"], [1, "#7d0d28"],
];
export const RAMP_COMP: [number, string][] = [
  [0, "#e3f1f3"], [0.25, "#b0d6dc"], [0.5, "#6aabb6"], [0.75, "#2a7f8f"], [1, "#11505c"],
];

// Comparison series (3 validated all-pairs on white; a 4th is neutral grey, drawn dashed)
export const SERIES = ["#2f7fd0", "#ed264f", "#6300a3", "#8a96a8"];
// Diverging: Spinny red (negative) <-> light grey midpoint <-> teal (positive)
export const DIVERGING: [number, string][] = [[0, "#d81f48"], [0.25, "#f39aae"], [0.5, "#efecf3"], [0.75, "#6aabb6"], [1, "#1f6f7d"]];
