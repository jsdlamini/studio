// A course keeps its colours and its drawing everywhere. Each family is a set
// of neighbouring shades; `band` is dark enough for white text.
export type CourseLook = { band: string; deep: string; shades: string[]; day: string; night: string; onNight: string; art: "rings" | "switches" | "cells" | "steps" };

const FAMILIES: Omit<CourseLook, "art">[] = [
  { band: "#b8445a", deep: "#8d3141", shades: ["#6b4a86", "#9a4a7c", "#b8445a", "#c14b40", "#bc5a3e"], day: "#f7e2e0", night: "#3b2a47", onNight: "#e98a86" },
  { band: "#2f7d70", deep: "#1f5a50", shades: ["#2f6c93", "#2c7a8c", "#2f7d70", "#377f58", "#4f8553"], day: "#dbebe5", night: "#1e3f4b", onNight: "#6dbfae" },
  { band: "#6359a8", deep: "#463e7c", shades: ["#2f62a3", "#4a63ae", "#6359a8", "#7d519b", "#96508a"], day: "#e5e2f0", night: "#2d305f", onNight: "#a99ee2" },
  { band: "#35669f", deep: "#24486f", shades: ["#2b7480", "#2f6c93", "#35669f", "#4a63ae", "#6359a8"], day: "#dde8f3", night: "#20386a", onNight: "#86b0e4" },
  { band: "#944a72", deep: "#6b3253", shades: ["#6359a8", "#7d519b", "#944a72", "#b0465f", "#b8445a"], day: "#f2e1ea", night: "#3a2a52", onNight: "#d996bb" },
  { band: "#3b7a52", deep: "#28563a", shades: ["#2f7d70", "#377f63", "#3b7a52", "#55803f", "#2c7a8c"], day: "#dfedde", night: "#1f4442", onNight: "#86c795" },
];
const ART = ["rings", "switches", "cells", "steps"] as const;

export function courseLook(course: { id: number }): CourseLook {
  return { ...FAMILIES[course.id % FAMILIES.length], art: ART[(course.id + Math.floor(course.id / FAMILIES.length)) % ART.length] };
}
