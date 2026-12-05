import { supabase } from "./supabase";
import { isPersonal, PERSONAL_LABEL } from "./courses";
import type { Deadline } from "../types";

// Each course's color (supabase/migrations/20261126120000_course_colors.sql). No UI here; Calendar.tsx calls these.
// A saved color is a position in PALETTE, never a hex value, so the palette can change without touching saved rows.

// The 12 course colors. A saved color is its position here, so positions never move; the order new courses get
// them is NEW_COURSE_ORDER below. Each has three values, the way Notion Calendar draws an event: hex is the bar
// down its left edge (and the course's dot everywhere), fill is the pale wash behind the title, text is the title.
// The hexes are bright and saturated to sit with the app's lime, and none is a yellow-green, so a course never
// looks like the brand lime (a selected thing). That's why slot 2 is emerald and slot 10, once lime, is now fuchsia;
// the rest keep the hue of the color that used to sit in their spot, so saved choices still look like what was picked. fill is 20% of the hex on white, and text is the
// hex darkened until it reads on that fill at 5.2:1 or better. Dots on white can be fainter than 3:1 (yellow, sky),
// which is fine because a course's name is always written next to its color, so color is never the only clue.
// Keep the length in sync with the CHECK in supabase/migrations/20261126120000_course_colors.sql.
export const PALETTE = [
  { name: "Blue", hex: "#1f9bff", fill: "#d2ebff", text: "#1462a1" },
  { name: "Orange", hex: "#ff7a1a", fill: "#ffe4d1", text: "#994910" },
  { name: "Emerald", hex: "#10b981", fill: "#cff1e6", text: "#096d4c" },
  { name: "Yellow", hex: "#ffc400", fill: "#fff3cc", text: "#7d6000" },
  { name: "Purple", hex: "#a259ff", fill: "#ecdeff", text: "#733fb5" },
  { name: "Sky", hex: "#00c6f0", fill: "#ccf4fc", text: "#006b82" },
  { name: "Pink", hex: "#ff4fa8", fill: "#ffdcee", text: "#a1326a" },
  { name: "Mint", hex: "#10d4ae", fill: "#cff6ef", text: "#086e5a" },
  { name: "Red", hex: "#ff3b30", fill: "#ffd8d6", text: "#ab2820" },
  { name: "Indigo", hex: "#5b5cff", fill: "#dedeff", text: "#4849c9" },
  { name: "Fuchsia", hex: "#d946ef", fill: "#f7dafc", text: "#912fa0" },
  { name: "Brown", hex: "#d9893a", fill: "#f7e7d8", text: "#875524" },
];

// The order new courses get colors, as in Notion Calendar: blue (the only course gets blue), purple, orange,
// yellow, green, then red and the rest. Positions in PALETTE.
const NEW_COURSE_ORDER = [0, 4, 1, 3, 2, 8, 5, 6, 7, 9, 10, 11];

// Personal items are all one grey (Notion Calendar's), so they never look like another course. Not changeable.
export const PERSONAL_COLOR = "#b3b4b1";
const PERSONAL = { fill: "#f6f4f2", text: "#6b6b69" };

// The wash and title colors that go with a color from colorMap, for drawing an event
export function chipColors(hex: string | undefined): { fill: string; text: string } | null {
  if (hex === PERSONAL_COLOR) return PERSONAL;
  return PALETTE.find((c) => c.hex === hex) ?? null;
}

// Course -> position in PALETTE
export type ColorChoices = Record<string, number>;

// The logged in user's saved colors
export async function loadCourseColors(): Promise<ColorChoices> {
  const { data, error } = await supabase.from("course_colors").select("course, color");
  if (error) throw new Error(`Couldn't load course colors: ${error.message}`);
  return Object.fromEntries(data.map((row) => [row.course, row.color]));
}

// Save colors the app picked for new courses. A color already saved (say, picked on another device a moment ago) wins.
export async function rememberCourseColors(choices: ColorChoices): Promise<void> {
  const rows = Object.entries(choices).map(([course, color]) => ({ course, color }));
  if (rows.length === 0) return;
  const { error } = await supabase.from("course_colors").upsert(rows, { onConflict: "user_id,course", ignoreDuplicates: true });
  if (error) throw new Error(`Couldn't save course colors: ${error.message}`);
}

// The student picked a color for a course
export async function setCourseColor(course: string, color: number): Promise<void> {
  const { error } = await supabase.from("course_colors").upsert({ course, color }, { onConflict: "user_id,course" });
  if (error) throw new Error(`Couldn't save the color: ${error.message}`);
}

// Every course on the calendar with its color: saved ones as saved, and new ones given the least used color
// (the first one on a tie), so with nothing saved courses go down the palette in alphabetical order.
// `added` is the new ones, for rememberCourseColors.
export function assignColors(deadlines: Deadline[], saved: ColorChoices): { choices: ColorChoices; added: ColorChoices } {
  const courses = [...new Set(deadlines.flatMap((d) => (d.course === null ? [] : [d.course])))].sort();
  const choices: ColorChoices = {};
  const uses = PALETTE.map(() => 0);
  for (const course of courses) {
    if (course in saved) {
      choices[course] = saved[course];
      uses[saved[course]] += 1;
    }
  }
  const added: ColorChoices = {};
  for (const course of courses) {
    if (course in choices) continue;
    // The least used color, the earliest in NEW_COURSE_ORDER on a tie
    const color = NEW_COURSE_ORDER.reduce((best, c) => (uses[c] < uses[best] ? c : best));
    choices[course] = added[course] = color;
    uses[color] += 1;
  }
  return { choices, added };
}

// Course -> hex for drawing, keyed by courseLabel so personal items are under "Personal" (listed last)
export function colorMap(deadlines: Deadline[], choices: ColorChoices): Record<string, string> {
  const colors: Record<string, string> = Object.fromEntries(
    Object.entries(choices)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([course, color]) => [course, PALETTE[color]?.hex ?? PALETTE[0].hex])
  );
  if (deadlines.some(isPersonal)) colors[PERSONAL_LABEL] = PERSONAL_COLOR;
  return colors;
}
