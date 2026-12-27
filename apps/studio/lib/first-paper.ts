// Six quick challenges for the front page. Each one adds to the same small
// program, and at the end the program draws the graph in a paper.

export type PaperStop = {
  id: string;
  name: string;
  /** Lines of code. A leading "+" marks what this stop adds. */
  code: string[];
  prints: string;
  ask: string;
  options: string[];
  answer: number;
  /** Shown after a wrong choice. */
  nudge: string;
  /** What the student can now do, for the "well done" message. */
  learnt: string;
};

export const PAPER_STOPS: PaperStop[] = [
  {
    id: "print", name: "Print",
    code: ['+print("Rain this week")'],
    prints: "Rain this week",
    ask: "What will the screen show?", options: ["print", "Rain this week", "Nothing"], answer: 1,
    nudge: "Not quite. Look at the words between the quotes.",
    learnt: "You can make a program say something.",
  },
  {
    id: "variables", name: "Variables",
    code: ["+monday = 4", "+tuesday = 12", "+print(monday + tuesday)"],
    prints: "16",
    ask: "What does the last line print?", options: ["16", "412", "12"], answer: 0,
    nudge: "Not quite. These are numbers, so plus adds them.",
    learnt: "You can give a number a name and use it again.",
  },
  {
    id: "decisions", name: "Decisions",
    code: [" monday = 4", " tuesday = 12", "+if tuesday > 10:", '+    print("Heavy rain")'],
    prints: "Heavy rain",
    ask: "Tuesday had 12 mm. What is printed?", options: ["12", "Nothing", "Heavy rain"], answer: 2,
    nudge: "Not quite. Is 12 more than 10?",
    learnt: "You can read a program that decides.",
  },
  {
    id: "loops", name: "Loops",
    code: ["+total = 0", "+for mm in (4, 12, 3, 15, 8):", "+    total += mm", "+    print(total)"],
    prints: "4  16  19  34  42",
    ask: "It prints a total for each day. What is the last one?", options: ["8", "42", "15"], answer: 1,
    nudge: "Not quite. Add all five numbers together.",
    learnt: "You followed a loop to the end.",
  },
  {
    id: "functions", name: "Functions",
    code: ["+def add_up(days):", "     total = 0", "     for mm in days:", "         total += mm", "+    return total", "+print(add_up((4, 12, 3, 15, 8)))"],
    prints: "42",
    ask: "What does add_up give back for this week?", options: ["8", "5", "42"], answer: 2,
    nudge: "Not quite. It returns the total after the loop has finished.",
    learnt: "You know what a function gives back.",
  },
  {
    id: "lists", name: "Lists",
    code: [" def running(days):", "     total = 0", "+    totals = []", "     for mm in days:", "         total += mm", "+        totals.append(total)", "+    return totals", "+print(running([4, 12, 3, 15, 8]))"],
    prints: "[4, 16, 19, 34, 42]",
    ask: "How many totals does the list hold?", options: ["5", "1", "42"], answer: 0,
    nudge: "Not quite. One total is added for each day.",
    learnt: "You can keep results in a list.",
  },
];

export const PAPER_XP = 10;
export const paperKey = (stop: PaperStop) => `paper:${stop.id}`;
export const isPaperKey = (key: string) => PAPER_STOPS.some((s) => paperKey(s) === key);

/** How many stops are done, counted from the first. */
export function paperDone(solved: Iterable<string>): number {
  const have = new Set(solved);
  const open = PAPER_STOPS.findIndex((s) => !have.has(paperKey(s)));
  return open === -1 ? PAPER_STOPS.length : open;
}
