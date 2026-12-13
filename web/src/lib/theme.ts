// Chart colours for the light design (white cards on a soft grey page), from the user's reference palettes:
// Cars24 = coral, Spinny = navy blue on every chart. Validated (light mode, white surface) with the dataviz validator.
export const C = {
  ink: "#f3f5f8", panel: "#ffffff", line: "#d5dce6", grid: "#edf0f4", text: "#14213d", muted: "#52617a",
  gold: "#b8502a", c24: "#e0602f", spn: "#3b6ea5", good: "#23804f", warn: "#9a6210", bad: "#c43a4a", navy: "#11395d",
};
export const platformColor = (p: string) => (p === "Spinny" ? C.spn : C.c24);

// Sequential single-hue ramps for a light surface: pale (low) -> deep (high)
export const RAMP_C24: [number, string][] = [
  [0, "#fdeee6"], [0.25, "#f9c4a8"], [0.5, "#f0905f"], [0.75, "#d5602f"], [1, "#8d2f18"],
];
export const RAMP_BLUE: [number, string][] = [
  [0, "#e8eef5"], [0.25, "#b9cbe0"], [0.5, "#7d9cc0"], [0.75, "#3f6593"], [1, "#11395d"],
];

// Comparison series (3 validated all-pairs on white; a 4th is neutral grey, drawn dashed)
export const SERIES = ["#2f7fd0", "#e0602f", "#0f9478", "#8a96a8"];
// Diverging: coral (negative) <-> light grey midpoint <-> navy blue (positive)
export const DIVERGING: [number, string][] = [[0, "#d5602f"], [0.25, "#f0a580"], [0.5, "#eceff3"], [0.75, "#7d9cc0"], [1, "#2f5d8c"]];
