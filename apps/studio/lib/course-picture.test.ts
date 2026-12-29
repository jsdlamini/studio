import { describe, expect, it } from "vitest";
import { coursePictures, courseSubject } from "./course-picture";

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

describe("coursePictures", () => {
  it("never gives two courses the same picture and arrangement, whatever the order", () => {
    const list = [{ id: 9, title: "Python" }, { id: 2, title: "Java" }, { id: 5, title: "Algebra" }];
    const pictures = coursePictures(list);
    expect(pictures.get(2)).toEqual({ subject: "programming", arrangement: 0 });
    expect(pictures.get(9)).toEqual({ subject: "programming", arrangement: 1 });
    expect(coursePictures([...list].reverse()).get(9)).toEqual(pictures.get(9));
  });
});
