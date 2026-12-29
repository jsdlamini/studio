import { describe, expect, it } from "vitest";
import { roadStops } from "./course-road";

const now = new Date(2026, 11, 29, 10);
const on = (month: number, day: number, year = 2027) => new Date(year, month - 1, day, 15).toISOString();

describe("roadStops", () => {
  it("puts later work further along, with its date", () => {
    const stops = roadStops([on(1, 22), on(1, 8)], now, 886);
    expect(stops.map((s) => s.label)).toEqual(["Fri 8 Jan", "Fri 22 Jan"]);
    expect(stops[0].x).toBeLessThan(stops[1].x);
  });
  it("leaves out work before today and after five weeks, and keeps work from earlier today", () => {
    const early = new Date(2026, 11, 29, 8).toISOString();
    expect(roadStops([on(12, 28, 2026), early, on(2, 20)], now, 886).map((s) => s.label)).toEqual(["Tue 29 Dec"]);
  });
  it("shares a label when dates would overlap", () => {
    expect(roadStops([on(1, 8), on(1, 8)], now, 886)).toMatchObject([{ dots: 2, label: "Fri 8 Jan" }]);
    expect(roadStops([on(1, 8), on(1, 11)], now, 886)).toMatchObject([{ dots: 2, label: "8 to 11 Jan" }]);
    expect(roadStops([on(12, 31, 2026), on(1, 2)], now, 886)).toMatchObject([{ dots: 2, label: "31 Dec to 2 Jan" }]);
    expect(roadStops([4, 5, 6, 7, 8].map((d) => on(1, d)), now, 886)).toMatchObject([{ dots: 1, label: "5 due, 4 to 8 Jan" }]);
  });
  it.each([300, 358, 474, 886])("keeps labels apart and on a road %d wide", (width) => {
    const every = Array.from({ length: 12 }, (_, i) => new Date(2026, 11, 30 + i * 3, 12).toISOString());
    const stops = roadStops(every, now, width);
    stops.forEach((s, i) => {
      const end = s.x + 14 + (s.dots - 1) * 17 + 7 + s.label.length * 7.9;
      expect(end).toBeLessThan(stops[i + 1]?.x ?? width);
    });
  });
});
