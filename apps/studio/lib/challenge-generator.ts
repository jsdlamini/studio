// Builds the graded problem library. Each concept becomes one Python and one
// C++ challenge with hidden tests whose expected outputs are computed here.
// Starters read the input and leave the thinking to the student.

import type { ChallengeSeed } from "./challenges";

type Concept = {
  slug: string;
  difficulty: "easy" | "medium" | "hard";
  points: number;
  statement: string;
  hint: string;
  /** How the starter reads input: n integers per the listed names, a list
   *  (count, then the values), or one line of text. */
  read: string[] | "list" | "line";
  inputs: string[];
  solve: (input: string) => string | number;
};

const ints = (s: string): number[] => s.trim().split(/\s+/).map(Number);
const list = (s: string): number[] => ints(s).slice(1);
const line = (s: string): string => s.replace(/\n$/, "");
const nums = (...rows: number[][]) => rows.map((r) => r.join("\n") + "\n");
const lists = (...rows: number[][]) => rows.map((r) => `${r.length}\n${r.join(" ")}\n`);
const lines = (...rows: string[]) => rows.map((r) => `${r}\n`);
const isPrime = (n: number) => {
  if (n < 2) return false;
  for (let d = 2; d * d <= n; d++) if (n % d === 0) return false;
  return true;
};
const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a);

const CONCEPTS: Concept[] = [
  { slug: "sum-two", difficulty: "easy", points: 10, read: ["a", "b"], inputs: nums([2, 5], [-4, 9], [0, 0], [1200, 850]),
    statement: "Read two integers and print their sum.", hint: "Both values are already read for you. Add them inside print.",
    solve: (s) => ints(s)[0] + ints(s)[1] },
  { slug: "max-two", difficulty: "easy", points: 10, read: ["a", "b"], inputs: nums([3, 8], [9, 2], [-5, -1], [4, 4]),
    statement: "Read two integers and print the larger one.", hint: "Use if and else to compare them.",
    solve: (s) => Math.max(...ints(s)) },
  { slug: "square", difficulty: "easy", points: 5, read: ["n"], inputs: nums([4], [0], [-7], [25]),
    statement: "Read an integer N and print N multiplied by itself.", hint: "Multiply n by n.", solve: (s) => ints(s)[0] ** 2 },
  { slug: "even-odd", difficulty: "easy", points: 5, read: ["n"], inputs: nums([8], [7], [0], [-3]),
    statement: "Read an integer and print `even` or `odd`.", hint: "What is the remainder when an even number is divided by 2?",
    solve: (s) => (ints(s)[0] % 2 === 0 ? "even" : "odd") },
  { slug: "count-to-n", difficulty: "easy", points: 10, read: ["n"], inputs: nums([5], [1], [8]),
    statement: "Read an integer N and print the numbers 1 to N, one per line.", hint: "Does your loop include N itself?",
    solve: (s) => Array.from({ length: ints(s)[0] }, (_, i) => i + 1).join("\n") },
  { slug: "sum-to-n", difficulty: "easy", points: 10, read: ["n"], inputs: nums([10], [1], [100]),
    statement: "Read an integer N and print the sum of all integers from 1 to N.", hint: "Start a total at 0 and add each number to it in a loop.",
    solve: (s) => (ints(s)[0] * (ints(s)[0] + 1)) / 2 },
  { slug: "sum-digits", difficulty: "easy", points: 10, read: ["n"], inputs: nums([345], [0], [9999], [1002]),
    statement: "Read a non-negative integer and print the sum of its digits. For `345` the answer is `12`.", hint: "n % 10 gives the last digit. Whole-number division by 10 removes it.",
    solve: (s) => [...String(ints(s)[0])].reduce((t, d) => t + Number(d), 0) },
  { slug: "factorial", difficulty: "medium", points: 15, read: ["n"], inputs: nums([5], [1], [12], [0]),
    statement: "Read an integer N (0 to 12) and print N factorial: 1 × 2 × ... × N. The factorial of 0 is 1.", hint: "Start with 1, not 0, and multiply in a loop.",
    solve: (s) => { let f = 1; for (let i = 2; i <= ints(s)[0]; i++) f *= i; return f; } },
  { slug: "fibonacci", difficulty: "medium", points: 20, read: ["n"], inputs: nums([7], [0], [1], [15]),
    statement: "The Fibonacci numbers start 0, 1, and each one after that is the sum of the two before it. Read N and print the N-th number, counting from 0. For `7` the answer is `13`.", hint: "Keep the last two numbers in two variables and move them along.",
    solve: (s) => { let [a, b] = [0, 1]; for (let i = 0; i < ints(s)[0]; i++) [a, b] = [b, a + b]; return a; } },
  { slug: "gcd", difficulty: "medium", points: 15, read: ["a", "b"], inputs: nums([12, 18], [7, 5], [100, 75], [9, 9]),
    statement: "Read two positive integers and print the largest number that divides both exactly.", hint: "Replace (a, b) with (b, a % b) until b is 0.",
    solve: (s) => gcd(ints(s)[0], ints(s)[1]) },
  { slug: "leap-year", difficulty: "medium", points: 15, read: ["year"], inputs: nums([2024], [1900], [2000], [2027]),
    statement: "A year is a leap year if it divides by 4, except that years dividing by 100 must also divide by 400. Read a year and print `yes` if it is a leap year, otherwise `no`.", hint: "Test 1900 and 2000 by hand. They behave differently.",
    solve: (s) => { const y = ints(s)[0]; return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? "yes" : "no"; } },
  { slug: "grade", difficulty: "easy", points: 10, read: ["mark"], inputs: nums([85], [50], [49], [70], [0]),
    statement: "Read a mark from 0 to 100. Print `Distinction` for 80 or more, `Credit` for 65 to 79, `Pass` for 50 to 64, and `Fail` below 50.", hint: "Check the highest grade first.",
    solve: (s) => { const m = ints(s)[0]; return m >= 80 ? "Distinction" : m >= 65 ? "Credit" : m >= 50 ? "Pass" : "Fail"; } },
  { slug: "prime", difficulty: "medium", points: 20, read: ["n"], inputs: nums([7], [1], [2], [91], [97]),
    statement: "Read a positive integer. Print `prime` if only 1 and itself divide it, otherwise `not prime`. Remember that 1 is not prime.", hint: "Try dividing by every number from 2 upwards. One exact division settles it.",
    solve: (s) => (isPrime(ints(s)[0]) ? "prime" : "not prime") },
  { slug: "times-table", difficulty: "easy", points: 10, read: ["n"], inputs: nums([3], [12]),
    statement: "Read N and print its times table from 1 to 10, one line each, in the form `3 x 1 = 3`.", hint: "Print the variable, the text and the answer on one line.",
    solve: (s) => Array.from({ length: 10 }, (_, i) => `${ints(s)[0]} x ${i + 1} = ${ints(s)[0] * (i + 1)}`).join("\n") },
  { slug: "triangle", difficulty: "easy", points: 10, read: ["n"], inputs: nums([4], [1], [6]),
    statement: "Read N and print a triangle of stars: one star on the first line, two on the second, up to N.", hint: "The number of stars is the same as the line number.",
    solve: (s) => Array.from({ length: ints(s)[0] }, (_, i) => "*".repeat(i + 1)).join("\n") },
  { slug: "taxi-change", difficulty: "medium", points: 15, read: ["fare", "paid"], inputs: nums([18, 50], [20, 20], [35, 100], [40, 30]),
    statement: "A kombi conductor is paid in whole emalangeni. Read the fare and the amount paid. Print the change, or `Short by X` if the passenger paid too little.", hint: "Decide which of the two amounts is bigger before you subtract.",
    solve: (s) => { const [f, p] = ints(s); return p >= f ? p - f : `Short by ${f - p}`; } },
  { slug: "total", difficulty: "easy", points: 10, read: "list", inputs: lists([4, 9, 2], [10], [-3, 3, 5, 5]),
    statement: "The first line is a count N. The second line has N integers. Print their total.", hint: "Add each number to a running total.",
    solve: (s) => list(s).reduce((a, b) => a + b, 0) },
  { slug: "largest", difficulty: "medium", points: 15, read: "list", inputs: lists([4, 9, 2], [-8, -3, -12], [5], [1, 2, 3, 4]),
    statement: "The first line is a count N. The second line has N integers. Print the largest. The numbers may all be negative.", hint: "Start with the first number as your best so far, not with 0.",
    solve: (s) => Math.max(...list(s)) },
  { slug: "count-passes", difficulty: "medium", points: 15, read: "list", inputs: lists([72, 48, 50, 33], [10, 20], [100, 99, 50]),
    statement: "The first line is a count N. The second line has N marks. Print how many are 50 or more.", hint: "Use a counter and an if inside the loop.",
    solve: (s) => list(s).filter((m) => m >= 50).length },
  { slug: "reverse-list", difficulty: "medium", points: 15, read: "list", inputs: lists([1, 2, 3], [9], [5, 5, 8, 1]),
    statement: "The first line is a count N. The second line has N integers. Print them in reverse order on one line, separated by single spaces.", hint: "Start from the last position and count down.",
    solve: (s) => list(s).reverse().join(" ") },
  { slug: "sort-marks", difficulty: "hard", points: 30, read: "list", inputs: lists([64, 12, 88, 40], [3, 2, 1], [7, 7, 1]),
    statement: "The first line is a count N. The second line has N marks. Print them from smallest to largest on one line, separated by single spaces. Try writing the sort yourself before using a built-in one.", hint: "Bubble sort: walk through the list swapping neighbours that are in the wrong order, and repeat until nothing moves.",
    solve: (s) => list(s).sort((a, b) => a - b).join(" ") },
  { slug: "find-position", difficulty: "medium", points: 20, read: "list", inputs: lists([3, 5, 9, 3], [8, 1, 2, 3], [4, 6, 4]),
    statement: "The first line is a count N. The second line has N integers. The first of them is the number to look for. Print its position among the remaining numbers, counting from 1, or `not found`. For `3 5 9 3` the answer is `3`.", hint: "Go through the remaining numbers with a loop and stop at the first match.",
    solve: (s) => { const [t, ...rest] = list(s); const i = rest.indexOf(t); return i < 0 ? "not found" : i + 1; } },
  { slug: "count-vowels", difficulty: "medium", points: 15, read: "line", inputs: lines("Mbabane city", "rhythm", "AEIOU and a"),
    statement: "Read a line of text and print how many vowels (a, e, i, o, u) it has. Count capital letters too.", hint: "Make the text lower case first, then check each letter.",
    solve: (s) => (line(s).match(/[aeiou]/gi) || []).length },
  { slug: "initials", difficulty: "medium", points: 20, read: "line", inputs: lines("thandi dlamini", "Sipho Bheki Mamba", "lindiwe"),
    statement: "Read a full name and print its initials as capital letters with no spaces. For `thandi dlamini` print `TD`.", hint: "Split the name into words and take the first letter of each.",
    solve: (s) => line(s).split(/\s+/).map((w) => w[0].toUpperCase()).join("") },
  { slug: "caesar", difficulty: "hard", points: 30, read: "line", inputs: lines("attack at dawn", "xyz", "Hello, Zodwa!"),
    statement: "Hide a message by moving every letter 3 places forward in the alphabet, wrapping from z back to a. Keep capitals as capitals and leave everything else unchanged. For `xyz` print `abc`.", hint: "Turn a letter into a number from 0 to 25, add 3, and use % 26 to wrap around.",
    solve: (s) => line(s).replace(/[a-z]/gi, (c) => { const base = c <= "Z" ? 65 : 97; return String.fromCharCode(((c.charCodeAt(0) - base + 3) % 26) + base); }) },
];

function starterPy(read: Concept["read"]): string {
  if (read === "list") return "n = int(input())\nnumbers = [int(x) for x in input().split()]\n# write your solution here\n";
  if (read === "line") return "text = input()\n# write your solution here\n";
  return `${read.map((name) => `${name} = int(input())`).join("\n")}\n# write your solution here\n`;
}

function starterCpp(read: Concept["read"]): string {
  const wrap = (includes: string[], body: string[]) =>
    `${includes.map((h) => `#include <${h}>`).join("\n")}\n\nint main() {\n${body.map((l) => `    ${l}`).join("\n")}\n    // write your solution here\n    return 0;\n}\n`;
  if (read === "list") {
    return wrap(["iostream", "vector"], ["int n;", "std::cin >> n;", "std::vector<int> numbers(n);", "for (int i = 0; i < n; i++) std::cin >> numbers[i];"]);
  }
  if (read === "line") return wrap(["iostream", "string"], ["std::string text;", "std::getline(std::cin, text);"]);
  return wrap(["iostream"], [`int ${read.join(", ")};`, `std::cin >> ${read.join(" >> ")};`]);
}

export function generateChallenges(): ChallengeSeed[] {
  return CONCEPTS.flatMap((c) =>
    (["python", "cpp"] as const).map((language): ChallengeSeed => ({
      slug: `${language === "python" ? "py" : "cpp"}-gen-${c.slug}-1`,
      language,
      difficulty: c.difficulty,
      points: c.points,
      statement_md: c.statement,
      starter_code: language === "python" ? starterPy(c.read) : starterCpp(c.read),
      test_mode: "io",
      sample_input: c.inputs[0],
      hints: [c.hint],
      hidden_tests: c.inputs.map((input) => ({ input, expected: String(c.solve(input)) })),
    }))
  );
}
