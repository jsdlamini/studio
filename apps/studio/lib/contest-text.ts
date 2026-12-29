// Words for contests and practice problems. No database here, so pages in the
// browser can use it too.

/** "With the 25 points you have now, you would be in position 2 of 4." */
export function latePlace(late: { points: number; solved: number; penalty: number; position: number; of: number }, scoring: string): string {
  const have = scoring === "icpc"
    ? `${late.solved} solved and a penalty of ${late.penalty}`
    : `the ${late.points} ${late.points === 1 ? "point" : "points"} you have now`;
  return `With ${have}, you would be in position ${late.position} of ${late.of}.`;
}

export type Phase = "live" | "soon" | "over";

export function contestPhase(startsAt: string | Date | null, endsAt: string | Date | null, now = Date.now()): Phase {
  if (endsAt && new Date(endsAt).getTime() <= now) return "over";
  if (startsAt && new Date(startsAt).getTime() > now) return "soon";
  return "live";
}

const TITLES: Record<string, string> = {
  hello: "Say hello",
  "sum-two": "Sum of two",
  "gen-sum-two-1": "Add two numbers",
  "gen-max-two-1": "Larger of two",
  "gen-even-odd-1": "Odd or even",
  "even-odd": "Even or odd",
  fizzbuzz: "FizzBuzz",
  "max-three": "Largest of three",
  reverse: "Reverse a word",
  unittest: "Write a function",
  "gen-count-to-n-1": "Count to N",
  "gen-sum-to-n-1": "Sum to N",
  "gen-gcd-1": "Greatest common divisor",
  "gen-prime-1": "Prime or not",
  "gen-grade-1": "Marks to grades",
  "gen-total-1": "Total of a list",
  "gen-largest-1": "Largest in a list",
  "gen-caesar-1": "Secret message",
};

/** "py-gen-leap-year-1" is "Leap year" to a person. */
export function problemTitle(slug: string): string {
  const key = slug.replace(/^(py|cpp)-/, "").replace(/^(gen-.+)-\d+$/, "$1-1");
  if (TITLES[key]) return TITLES[key];
  const words = key.replace(/^gen-(.+)-\d+$/, "$1").replace(/-/g, " ").trim();
  return words ? words[0].toUpperCase() + words.slice(1) : slug;
}

/** The statement as one plain line, for a list. */
export function problemSummary(markdown: string, max = 130): string {
  const text = markdown
    .replace(/```\w*\n?([\s\S]*?)```/g, "$1")
    .replace(/\*\*|`/g, "")
    .replace(/\n\s*-\s+/g, ", ")
    .replace(/:\s*, /g, ": ")
    .replace(/\s+/g, " ")
    .trim();
  if (text.length <= max) return text;
  return `${text.slice(0, max).replace(/\s+\S*$/, "").replace(/[.,:;]$/, "")}…`;
}

/** Where a problem's code lives. All problems of a language share one project, a file each. */
export function practicePlace(slug: string, language: string): { project: string; path: string } {
  const cpp = language === "cpp";
  return {
    project: cpp ? "C++ practice problems" : "Python practice problems",
    path: `${slug.replace(/^(py|cpp)-/, "").replace(/^gen-(.+)-1$/, "$1-practice")}.${cpp ? "cpp" : "py"}`,
  };
}
