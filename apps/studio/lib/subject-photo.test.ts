import { describe, expect, it } from "vitest";
import { coursePhotos, courseSubject } from "./subject-photo";

describe("courseSubject", () => {
  it.each([
    ["Computer Programming II", "programming"],
    ["Introduction to Computer Science", "computing"],
    ["IT Tools and Applications", "office"],
    ["Introduction to Databases", "databases"],
    ["Computer Networks", "networks"],
    ["Programming in C++", "programming"],
    ["Web Programming", "web"],
    ["Discrete Mathematics", "maths"],
    ["Probability and Statistics", "statistics"],
    ["Research Methods", "research"],
    ["Making it work", "research"],
    ["English Literature", "research"],
  ])("%s", (title, subject) => expect(courseSubject(title)).toBe(subject));
});

describe("coursePhotos", () => {
  it("does not depend on the order of the list", () => {
    const list = [{ id: 9, title: "Python" }, { id: 2, title: "Java" }, { id: 5, title: "Algebra" }];
    const photos = coursePhotos(list);
    expect(photos.get(2)).toBe("code-editor");
    expect(photos.get(9)).toBe("code-on-monitor");
    expect(coursePhotos([...list].reverse())).toEqual(photos);
  });
  it("gives eight courses on one subject eight different photos", () => {
    const photos = coursePhotos(Array.from({ length: 8 }, (_, id) => ({ id, title: "Databases" })));
    expect(new Set(photos.values()).size).toBe(8);
  });
  it("still finds a photo when all of them are used", () => {
    const photos = coursePhotos(Array.from({ length: 40 }, (_, id) => ({ id, title: "Databases" })));
    expect([...photos.values()].every(Boolean)).toBe(true);
  });
});
