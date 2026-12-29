import { cppMain, r, type Topic } from "./topic";

export const forLoops: Topic = {
  order: 6,
  ids: ["py-for", "cpp-for"],
  titles: ["For Loops & Range", "For Loops"],
  hints: [
    "range(1, 6) stops before 6. Which last number do you need?",
    "A for loop has three parts: start; keep going while; change each time.",
  ],
  parts: [
    {
      title: "Doing it again",
      python: {
        teach: [
          "A `for` loop repeats the indented lines. The loop variable gets a new value each time round.",
          "`range(1, 6)` gives 1, 2, 3, 4, 5. It stops **before** the last number. `range(5)` starts at 0, and `range(10, 0, -2)` counts down in steps of two.",
        ],
        example: r`for day in range(1, 4):
    print("Day", day)
print("Rest")
`,
        quiz: { code: "for i in range(2, 5):\n    print(i)", options: ["2 3 4 5", "2 3 4", "3 4 5"], answer: 1, why: "It starts at 2 and stops before 5.", lines: true },
      },
      cpp: {
        teach: [
          "A `for` loop repeats a block. It has three parts: where to start, how long to keep going, and what to change each time.",
          "`for (int i = 1; i <= 5; i++)` gives i the values 1 to 5. `i++` adds one, `i--` takes one off, and `i += 2` goes in steps of two.",
        ],
        example: cppMain(r`for (int day = 1; day <= 3; day++) {
    std::cout << "Day " << day << std::endl;
}
std::cout << "Rest" << std::endl;`),
        quiz: { code: "for (int i = 2; i < 5; i++) {\n    std::cout << i << std::endl;\n}", options: ["2 3 4 5", "2 3 4", "3 4 5"], answer: 1, why: "It starts at 2 and stops as soon as i < 5 is false.", lines: true },
      },
      problems: [
        { id: "count", old: [0, 0], title: "Count to five", prompt: "Use a loop to print the numbers 1 to 5, one per line.", prints: "1\n2\n3\n4\n5" },
        { id: "table", title: "Any times table", prompt: "Read a number and print its times table from 1 to 10, one line each, like `7 x 1 = 7`.", tests: [["7\n", "7 x 1 = 7\n7 x 2 = 14\n7 x 3 = 21\n7 x 4 = 28\n7 x 5 = 35\n7 x 6 = 42\n7 x 7 = 49\n7 x 8 = 56\n7 x 9 = 63\n7 x 10 = 70"], ["12\n", "12 x 1 = 12\n12 x 2 = 24\n12 x 3 = 36\n12 x 4 = 48\n12 x 5 = 60\n12 x 6 = 72\n12 x 7 = 84\n12 x 8 = 96\n12 x 9 = 108\n12 x 10 = 120"]] },
      ],
    },
    {
      title: "Collecting an answer",
      python: {
        teach: [
          "Many loops build one answer bit by bit. Start a variable **before** the loop, change it **inside**, and print it **after**.",
          "Start a total at 0. The same pattern counts things: put an `if` in the loop and add 1 when it is true.",
          "`total += x` is a short way to write `total = total + x`.",
        ],
        example: r`n = int(input())
total = 0
for i in range(n):
    litres = int(input())
    total += litres
print("Milk this week:", total)
`,
        stdin: "3\n12\n9\n14\n",
        quiz: { code: "total = 0\nfor i in range(1, 4):\n    total += i\nprint(total)", options: ["3", "6", "10"], answer: 1, why: "It adds 1, 2 and 3." },
      },
      cpp: {
        teach: [
          "Many loops build one answer bit by bit. Start a variable **before** the loop, change it **inside**, and print it **after**.",
          "Start a total at 0. If you forget the `= 0`, it starts with a random value. The same pattern counts things: put an `if` in the loop and add 1 when it is true.",
          "`total += x;` is a short way to write `total = total + x;`.",
        ],
        example: cppMain(r`int n;
std::cin >> n;
int total = 0;
for (int i = 0; i < n; i++) {
    int litres;
    std::cin >> litres;
    total += litres;
}
std::cout << "Milk this week: " << total << std::endl;`),
        stdin: "3\n12\n9\n14\n",
        quiz: { code: "int total = 0;\nfor (int i = 1; i < 4; i++) total += i;\nstd::cout << total;", options: ["3", "6", "10"], answer: 1, why: "It adds 1, 2 and 3." },
      },
      problems: [
        { id: "sum-to", old: [4, 3], title: "Add up to n", prompt: "Read a whole number n. Print the sum of all the numbers from 1 to n. For 10, that is `55`.", tests: [["10\n", "55"], ["100\n", "5050"], ["1\n", "1"]] },
        { id: "passed", old: [11, 11], title: "How many did well?", prompt: "The first line says how many marks follow. Then comes one mark per line. Print how many of them are 60 or above.", tests: [["6\n55\n71\n48\n66\n80\n59\n", "3"], ["3\n60\n59\n61\n", "2"], ["2\n10\n20\n", "0"]] },
      ],
    },
    {
      title: "A loop inside a loop",
      python: {
        teach: [
          "A loop can hold another loop. For **each** turn of the outer one, the inner one runs from start to finish. Think of rows and columns.",
          "`print(x, end=\" \")` stays on the same line. An empty `print()` after the inner loop ends the row. For text there is a shortcut: `\"*\" * 4` gives `****`.",
        ],
        example: r`for row in range(1, 4):
    for seat in range(1, 6):
        print(row * 10 + seat, end=" ")
    print()
`,
        quiz: { code: 'count = 0\nfor a in range(3):\n    for b in range(4):\n        count += 1\nprint(count)', options: ["7", "12", "4"], answer: 1, why: "The inner loop runs 4 times for each of the 3 outer turns." },
      },
      cpp: {
        teach: [
          "A loop can hold another loop. For **each** turn of the outer one, the inner one runs from start to finish. Think of rows and columns.",
          "Print without `std::endl` in the inner loop to stay on the same line. Put the `std::endl` after it, to end the row.",
        ],
        example: cppMain(r`for (int row = 1; row <= 3; row++) {
    for (int seat = 1; seat <= 5; seat++) {
        std::cout << row * 10 + seat << " ";
    }
    std::cout << std::endl;
}`),
        quiz: { code: "int count = 0;\nfor (int a = 0; a < 3; a++)\n    for (int b = 0; b < 4; b++)\n        count++;\nstd::cout << count;", options: ["7", "12", "4"], answer: 1, why: "The inner loop runs 4 times for each of the 3 outer turns." },
      },
      problems: [
        { id: "stairs", title: "A staircase", prompt: "Read a height. Print a staircase of stars: one star on the first line, two on the second, and so on.", tests: [["4\n", "*\n**\n***\n****"], ["1\n", "*"], ["6\n", "*\n**\n***\n****\n*****\n******"]] },
        { id: "grid", title: "The full times table", prompt: "Read n. Print a table with n rows and n columns. The number in each place is its row times its column. Put a space between numbers.", tests: [["3\n", "1 2 3\n2 4 6\n3 6 9"], ["5\n", "1 2 3 4 5\n2 4 6 8 10\n3 6 9 12 15\n4 8 12 16 20\n5 10 15 20 25"], ["1\n", "1"]] },
      ],
    },
  ],
  challenge: {
    id: "rain-report",
    title: "The rain report",
    prompt: "A weather station sends its measurements. The first line says how many days there are. Then comes the rain for each day, in whole millimetres, one per line.\n\nPrint a report of four lines, as in the example: the total, the wettest day's rain, the number of dry days (0 mm), and the average as a whole number, with the decimals dropped.",
    tests: [["5\n4\n12\n0\n15\n8\n", "Total: 39\nHighest: 15\nDry days: 1\nAverage: 7"], ["3\n0\n0\n0\n", "Total: 0\nHighest: 0\nDry days: 3\nAverage: 0"], ["1\n27\n", "Total: 27\nHighest: 27\nDry days: 0\nAverage: 27"]],
    hint: "One loop can do all the work, with a variable for each answer. For the highest, ask each day: is this more than the best so far?",
  },
  bonus: [
    { id: "pyramid", title: "The pyramid", prompt: "Read a height and print a pyramid of stars. Each row has two more stars than the one above, and the rows are centred. There are no spaces after the stars.", tests: [["4\n", "   *\n  ***\n *****\n*******"], ["2\n", " *\n***"], ["1\n", "*"]], hint: "For height 4, write down the number of spaces and stars in each row. Can you get both from the row number?" },
    { id: "perfect", title: "Perfect numbers", prompt: "A number is perfect if the smaller numbers that divide it add up to the number itself. 6 is perfect, because 1 + 2 + 3 = 6.\n\nRead n and print every perfect number up to n, one per line.", tests: [["30\n", "6\n28"], ["6\n", "6"], ["500\n", "6\n28\n496"]] },
  ],
};
