// Which picture stands behind a course on the home page, chosen from its title.
export type Subject = "programming" | "computing" | "office" | "databases" | "networks" | "maths" | "statistics" | "web" | "research";

// The first match wins, so narrower subjects come before broader ones.
const SUBJECTS: [Subject, RegExp][] = [
  ["databases", /\b(databases?|sql|data (management|model+ing|warehous\w*))\b/],
  ["networks", /\b(networks?|networking|cyber ?security|(network|information|computer) security|internet of things|data communications?)\b/],
  ["web", /\b(web|html|front.?end|user interfaces?|ui|ux|human.computer|multimedia|graphic design)\b/],
  ["statistics", /\b(statistic\w*|probability|biostatistics|econometrics|data (science|analysis|analytics)|machine learning)\b/],
  ["programming", /\b(program+ing|python|java|javascript|c\+\+|software|algorithms?|data structures?|object.oriented|coding|compilers?)(?!\w)/],
  ["maths", /\b(math\w*|calculus|algebra|geometry|trigonometry|discrete structures|numerical (methods|analysis))\b/],
  ["office", /\b(ict|office|spreadsheets?|excel|word processing|computer (applications?|literacy|skills)|information technology|digital (literacy|skills))\b/],
  ["computing", /\b(comput\w*|informatics|operating systems?|digital (logic|electronics|systems)|architecture|microprocessors?)\b/],
];

/** Research, with its books and notes, suits any course no other subject fits. */
export function courseSubject(title: string): Subject {
  const text = title.toLowerCase();
  // Only capitals mean information technology; "it" is just a word.
  const technology = /\bIT\b/.test(title);
  return SUBJECTS.find(([subject, words]) => words.test(text) || (subject === "office" && technology))?.[0] ?? "research";
}

/** A picture for each course. Courses that share a subject get different
 *  arrangements of it, numbered by id so the order of the list does not matter. */
export function coursePictures(courses: { id: number; title: string }[]): Map<number, { subject: Subject; arrangement: number }> {
  const seen = new Map<Subject, number>();
  return new Map([...courses].sort((a, b) => a.id - b.id).map((course) => {
    const subject = courseSubject(course.title);
    const arrangement = seen.get(subject) ?? 0;
    seen.set(subject, arrangement + 1);
    return [course.id, { subject, arrangement }];
  }));
}
