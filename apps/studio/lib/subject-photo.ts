// Which photo stands behind a course on the home page, chosen from its title.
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

/** Research, with its books and libraries, suits any course no other subject fits. */
export function courseSubject(title: string): Subject {
  const text = title.toLowerCase();
  // Only capitals mean information technology; "it" is just a word.
  const technology = /\bIT\b/.test(title);
  return SUBJECTS.find(([subject, words]) => words.test(text) || (subject === "office" && technology))?.[0] ?? "research";
}

// Files in components/course-photos, best first.
const PHOTOS = {
  programming: ["code-editor", "code-on-monitor", "coder-at-laptop"],
  computing: ["motherboard", "circuit-board"],
  office: ["laptop-and-mug", "notebook-and-ruler"],
  databases: ["card-catalogue", "card-drawer", "server-aisle"],
  networks: ["network-switch", "green-cable"],
  maths: ["blackboard", "ruler"],
  statistics: ["dashboard", "calculator"],
  web: ["web-page-code", "designer-screen"],
  research: ["old-books", "library-reading-room", "bookshelves", "writing-notes"],
} as const satisfies Record<Subject, readonly string[]>;
export type CoursePhoto = (typeof PHOTOS)[Subject][number];

/** A photo for each course, no two alike until every suitable one is used.
 *  Given out by id, so the order of the list does not matter. */
export function coursePhotos(courses: { id: number; title: string }[]): Map<number, CoursePhoto> {
  const used = new Set<CoursePhoto>();
  return new Map([...courses].sort((a, b) => a.id - b.id).map((course) => {
    const own: readonly CoursePhoto[] = PHOTOS[courseSubject(course.title)];
    // Books and desks suit any course once its own subject has run out.
    const photo = [...own, ...PHOTOS.research, ...PHOTOS.office].find((name) => !used.has(name)) ?? own[course.id % own.length];
    used.add(photo);
    return [course.id, photo];
  }));
}
