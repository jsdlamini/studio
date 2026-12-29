import { cppMain, r, type Topic } from "./topic";

const LISTS = ["iostream", "vector"];

export const lists: Topic = {
  order: 8,
  ids: ["py-lists", "cpp-arrays"],
  titles: ["Lists", "Arrays"],
  hints: [
    "Positions start at 0. len(...) tells you how many items there are.",
    "Positions start at 0, so the last position is the size minus 1.",
  ],
  parts: [
    {
      title: "Many values, one name",
      python: {
        teach: [
          "A **list** keeps many values in order under one name: `[4, 8, 15]`. Each has a position, and positions start at **0**. So `nums[0]` is the first and `nums[-1]` is the last.",
          "`len(nums)` tells you how many there are. The last position is `len(nums) - 1`. Asking for one further stops the program with an \"index out of range\" error.",
          "This reads a whole line of numbers into a list: `nums = list(map(int, input().split()))`.",
        ],
        example: r`nums = list(map(int, input().split()))
print("First:", nums[0])
print("Last:", nums[-1])
print("How many:", len(nums))
`,
        stdin: "4 8 15 16\n",
        quiz: { code: "nums = [10, 20, 30, 40]\nprint(nums[2])", options: ["20", "30", "2"], answer: 1, why: "Positions start at 0, so position 2 is the third item." },
      },
      cpp: {
        teach: [
          "An **array** keeps many values in order under one name: `int nums[3] = {4, 8, 15};`. Each has a position, and positions start at **0**. The last position is the size minus 1. C++ does not warn you when you go further, it just gives nonsense.",
          "When the size is only known while the program runs, use a `std::vector`, from `#include <vector>`. `std::vector<int> nums(n);` makes room for n numbers, and `nums.size()` tells you how many there are.",
        ],
        example: cppMain(r`int n;
std::cin >> n;
std::vector<int> nums(n);
for (int i = 0; i < n; i++) std::cin >> nums[i];
std::cout << "First: " << nums[0] << std::endl;
std::cout << "Last: " << nums[n - 1] << std::endl;`, LISTS),
        stdin: "4\n4 8 15 16\n",
        quiz: { code: "int nums[4] = {10, 20, 30, 40};\nstd::cout << nums[2];", options: ["20", "30", "2"], answer: 1, why: "Positions start at 0, so position 2 is the third item." },
      },
      problems: [
        { id: "first", old: [6, 4], title: "The first one", prompt: "Make a list or array `nums` with the values 4, 8, 15 and 16. Print the first item, using its position.", prints: "4" },
        { id: "pick", title: "Pick by position", prompt: "The first line says how many numbers there are, the second line has the numbers, and the third line has a position. Positions start at 0. Print the number at that position.", tests: [["5\n4 8 15 16 23\n2\n", "15"], ["3\n7 1 9\n0\n", "7"], ["1\n42\n0\n", "42"]], hint: "In Python you can read the first line and not use it." },
      ],
    },
    {
      title: "Visiting every item",
      python: {
        teach: [
          "`for x in nums:` gives you each item in turn. Use it when you only need the values.",
          "`sum`, `max` and `min` do common work for you, but it pays to know how they work: start with the first item as the best so far, and replace it whenever you meet a better one.",
          "Some questions need two walks through the list. You cannot know which marks are above average until you have the average.",
        ],
        example: r`prices = list(map(int, input().split()))
best = prices[0]
for p in prices:
    if p < best:
        best = p
print("Cheapest:", best)
`,
        stdin: "12 7 9 15\n",
        quiz: { code: "total = 0\nfor x in [5, 1, 4]:\n    if x > 3:\n        total += x\nprint(total)", options: ["10", "9", "2"], answer: 1, why: "Only 5 and 4 are more than 3." },
      },
      cpp: {
        teach: [
          "`for (int x : nums)` gives you each item in turn. Use it when you only need the values, and a loop with `i` when you also need the position.",
          "To find the best, start with the first item as the best so far, and replace it whenever you meet a better one.",
          "Some questions need two walks through the list. You cannot know which marks are above average until you have the average.",
        ],
        example: cppMain(r`int n;
std::cin >> n;
std::vector<int> prices(n);
for (int i = 0; i < n; i++) std::cin >> prices[i];
int best = prices[0];
for (int p : prices) {
    if (p < best) best = p;
}
std::cout << "Cheapest: " << best << std::endl;`, LISTS),
        stdin: "4\n12 7 9 15\n",
        quiz: { code: "int nums[3] = {5, 1, 4}, total = 0;\nfor (int x : nums)\n    if (x > 3) total += x;\nstd::cout << total;", options: ["10", "9", "2"], answer: 1, why: "Only 5 and 4 are more than 3." },
      },
      problems: [
        { id: "largest", old: [2, 1], title: "The hottest day", prompt: "The first line says how many temperatures there are, and the second line has them. Print the highest.", tests: [["5\n21 25 19 28 22\n", "28"], ["3\n-5 -2 -9\n", "-2"], ["1\n30\n", "30"]], hint: "What goes wrong if you start with 0 and every temperature is below zero?" },
        { id: "above", title: "Above average", prompt: "The first line says how many marks there are, and the second line has them. Print how many marks are **above** the average.", tests: [["5\n50 60 70 80 90\n", "2"], ["4\n10 10 10 10\n", "0"], ["3\n1 1 2\n", "1"]], hint: "Walk through once for the average and once to count. The average can have decimals." },
      ],
    },
    {
      title: "Building a new list",
      python: {
        teach: [
          "Start with an empty list `[]` and use `append` to add items at the end. This way you can keep only what you want.",
          "`x in result` asks whether an item is already there. `sorted(nums)` gives a new list from small to large.",
          "To print a list without brackets and commas, put a star before it: `print(*nums)`.",
        ],
        example: r`marks = [45, 72, 38, 90]
passed = []
for m in marks:
    if m >= 50:
        passed.append(m)
print(*passed)
print(*sorted(marks))
`,
        quiz: { code: "a = []\na.append(3)\na.append(1)\nprint(a[0])", options: ["1", "3", "0"], answer: 1, why: "append adds at the end, so 3 is still first." },
      },
      cpp: {
        teach: [
          "Start with an empty `std::vector<int> result;` and use `result.push_back(x);` to add items at the end. This way you can keep only what you want.",
          "`std::sort(nums.begin(), nums.end());` puts a vector in order from small to large. It needs `#include <algorithm>`.",
          "Print a vector with a loop. Spaces at the end of a line do not matter here.",
        ],
        example: cppMain(r`std::vector<int> marks = {45, 72, 38, 90};
std::vector<int> passed;
for (int m : marks) {
    if (m >= 50) passed.push_back(m);
}
for (int m : passed) std::cout << m << " ";
std::cout << std::endl;`, LISTS),
        quiz: { code: "std::vector<int> a;\na.push_back(3);\na.push_back(1);\nstd::cout << a[0];", options: ["1", "3", "0"], answer: 1, why: "push_back adds at the end, so 3 is still first." },
      },
      problems: [
        { id: "backwards", title: "Last in, first out", prompt: "The first line says how many numbers there are, and the second line has them. Print them in the opposite order, on one line with spaces between.", tests: [["5\n1 2 3 4 5\n", "5 4 3 2 1"], ["2\n9 7\n", "7 9"], ["1\n8\n", "8"]] },
        { id: "unique", title: "The guest list", prompt: "Some guests signed twice. The first line says how many ticket numbers there are, and the second line has them. Print each number only once, in the order it **first** appeared, on one line.", tests: [["6\n4 7 4 9 7 1\n", "4 7 9 1"], ["3\n5 5 5\n", "5"], ["4\n3 2 1 0\n", "3 2 1 0"]], hint: "Build a new list. Before you add a number, check if it is already in there." },
      ],
    },
  ],
  challenge: {
    id: "marks",
    title: "The lecturer's mark list",
    prompt: "A lecturer wants a summary of a test. The first line says how many marks there are, and the second line has them.\n\nPrint four lines, as in the example: the highest mark, the lowest, how many passed (50 or above), and all the marks sorted from **high to low**.",
    tests: [["6\n45 72 38 90 50 66\n", "Highest: 90\nLowest: 38\nPassed: 4\nSorted: 90 72 66 50 45 38"], ["1\n49\n", "Highest: 49\nLowest: 49\nPassed: 0\nSorted: 49"], ["4\n80 80 20 100\n", "Highest: 100\nLowest: 20\nPassed: 3\nSorted: 100 80 80 20"]],
    hint: "If you sort first, the highest and lowest are easy to find.",
  },
  bonus: [
    { id: "dry-spell", title: "The longest dry spell", prompt: "The first line says how many days there are, and the second line has the rain for each day. Print the length of the longest run of days **in a row** without rain (0).", tests: [["10\n0 0 5 0 0 0 2 0 1 0\n", "3"], ["3\n4 5 6\n", "0"], ["5\n1 0 0 0 0\n", "4"]], hint: "Count the current run, and remember the best one so far. What must happen to the current run when it rains?" },
    { id: "pairs", title: "Two bags on the scale", prompt: "A donkey cart must carry exactly two bags that together have a given weight. The first line has the number of bags and the wanted weight. The second line has the weight of each bag.\n\nPrint how many different pairs of bags have exactly that weight together. Two bags with the same weight are still different bags.", tests: [["5 50\n20 30 25 25 40\n", "2"], ["3 10\n1 2 3\n", "0"], ["4 10\n5 5 5 5\n", "6"]], hint: "Take each bag, and try it only with the bags that come after it. Then no pair is counted twice." },
  ],
};
