import { cppMain, r, type Topic } from "./topic";

export const input: Topic = {
  order: 4,
  ids: ["py-input", "cpp-input"],
  titles: ["Input & Conversion", "Input with cin"],
  hints: [
    "input() always gives text. Wrap it in int(...) or float(...) before doing maths.",
    "Create the variable first, then read into it with std::cin >> name;",
  ],
  parts: [
    {
      title: "Asking for text",
      python: {
        teach: [
          "Until now your programs did the same thing every time. `input()` reads one line that someone types, so one program can serve many people.",
          "From here on, your program is tested with **several different inputs**. It has to work for all of them, not only the one you can see.",
          "Do not put a message inside `input()` in these challenges. Anything it prints counts as part of your answer.",
        ],
        example: r`town = input()
print("Welcome to", town)
print(f"{town}!")
`,
        stdin: "Manzini\n",
        quiz: { code: "a = input()\nb = input()\nprint(b)", stdin: "red\nblue\n", options: ["red", "blue", "red blue"], answer: 1, why: "The first input() takes the first line, red. The second takes blue." },
      },
      cpp: {
        teach: [
          "Until now your programs did the same thing every time. `std::cin >>` reads what someone types into a variable, so one program can serve many people.",
          "From here on, your program is tested with **several different inputs**. It has to work for all of them, not only the one you can see.",
          "`std::cin >>` reads one word and stops at a space or a new line. To read a whole line with spaces, use `std::getline(std::cin, name);`.",
        ],
        example: cppMain(r`std::string town;
std::cin >> town;
std::cout << "Welcome to " << town << std::endl;`, ["iostream", "string"]),
        stdin: "Manzini\n",
        quiz: { code: "std::string a, b;\nstd::cin >> a;\nstd::cin >> b;\nstd::cout << b;", stdin: "red\nblue\n", options: ["red", "blue", "red blue"], answer: 1, why: "The first one takes red. The second takes the next word, blue." },
      },
      problems: [
        { id: "greet", old: [1, 1], title: "Greet anyone", prompt: "Read a name and greet that person, like `Hello, Thandi`.", tests: [["Thandi\n", "Hello, Thandi"], ["Sipho\n", "Hello, Sipho"]] },
        { id: "surname", title: "Surname first", prompt: "A class list shows the surname first. Read a first name, then a surname, each on its own line. Print them as `Surname, Name`.", tests: [["Thandi\nMaseko\n", "Maseko, Thandi"], ["Ben\nNkosi\n", "Nkosi, Ben"]], hint: "You must read both before you can print anything. There is no space before the comma." },
      ],
    },
    {
      title: "Asking for numbers",
      python: {
        teach: [
          "`input()` always gives **text**, even when someone types 42. Text cannot be used for maths: `\"7\" + \"8\"` is `\"78\"`.",
          "`int(...)` turns the text into a whole number, and `float(...)` into a number with decimals. You can do it in one step: `n = int(input())`.",
        ],
        example: r`age = int(input())
print("Next year you will be", age + 1)
`,
        stdin: "19\n",
        quiz: { code: "n = input()\nprint(n * 2)", stdin: "12\n", options: ["24", "1212", "An error"], answer: 1, why: "n is text, so * 2 repeats it. int(input()) would give 24." },
      },
      cpp: {
        teach: [
          "The type of the variable decides how the input is read. With `int age;`, `std::cin >> age;` reads a whole number, ready for maths. Use `double` when there may be decimals.",
          "You can read several in one instruction: `std::cin >> a >> b;`. It does not matter whether they are on one line or on two.",
        ],
        example: cppMain(r`int age;
std::cin >> age;
std::cout << "Next year you will be " << age + 1 << std::endl;`),
        stdin: "19\n",
        quiz: { code: "std::string n;\nstd::cin >> n;\nstd::cout << n + n;", stdin: "12\n", options: ["24", "1212", "An error"], answer: 1, why: "n is text, so + joins it. With int n it would be 24." },
      },
      problems: [
        { id: "sum", old: [4, 4], title: "Add two numbers", prompt: "Read two whole numbers, each on its own line, and print their sum.", tests: [["7\n8\n", "15"], ["-5\n12\n", "7"], ["1000\n1\n", "1001"]] },
        { id: "minutes", old: [7, 7], title: "How long is the film?", prompt: "Read the length of a film in minutes. Print the whole hours, then the minutes left over, on one line with a space between. `135` gives `2 15`.", tests: [["135\n", "2 15"], ["59\n", "0 59"], ["180\n", "3 0"]] },
      ],
    },
    {
      title: "Several values on one line",
      python: {
        teach: [
          "People often type several values on one line, like `4 10`. `input().split()` cuts the line at the spaces and gives you the pieces.",
          "The pieces are still text. `map(int, ...)` turns each one into a whole number, so this reads two at once: `a, b = map(int, input().split())`.",
        ],
        example: r`length, width = map(int, input().split())
print("Area:", length * width)
print("Fence:", 2 * (length + width))
`,
        stdin: "12 5\n",
        quiz: { code: "a, b = input().split()\nprint(b + a)", stdin: "3 4\n", options: ["7", "43", "34"], answer: 1, why: "They are still text, so + joins them: b first, then a." },
      },
      cpp: {
        teach: [
          "`std::cin >>` skips spaces and new lines by itself, so values on one line are read exactly like values on separate lines.",
          "Mixed types are fine too. Create one variable of the right type for each value, and read them in the order they come.",
        ],
        example: cppMain(r`int length, width;
std::cin >> length >> width;
std::cout << "Area: " << length * width << std::endl;
std::cout << "Fence: " << 2 * (length + width) << std::endl;`),
        stdin: "12 5\n",
        quiz: { code: "std::string a, b;\nstd::cin >> a >> b;\nstd::cout << b + a;", stdin: "3 4\n", options: ["7", "43", "34"], answer: 1, why: "They are text, so + joins them: b first, then a." },
      },
      problems: [
        { id: "box", title: "Paint a box", prompt: "Read the length, width and height of a closed box, on one line. Print its volume, then the total area of its six sides, on one line with a space between.", tests: [["2 3 4\n", "24 52"], ["1 1 1\n", "1 6"], ["10 5 2\n", "100 160"]], hint: "The six sides come in three pairs: length by width, length by height, and width by height." },
        { id: "kombi", old: [12, 12], title: "Full kombis", prompt: "A kombi holds 15 passengers and leaves only when it is full. Read how many people are waiting. Print how many kombis leave, then how many people are left behind, on one line with a space between.", tests: [["47\n", "3 2"], ["30\n", "2 0"], ["9\n", "0 9"]] },
      ],
    },
  ],
  challenge: {
    id: "till",
    title: "The shop till",
    prompt: "Write the program for a small shop's till. It reads four lines: the item, the price of one in whole emalangeni, how many the customer buys, and the money the customer gives.\n\nPrint three lines, as in the example: what was bought, the total, and the change.",
    tests: [["Bread\n18\n3\n100\n", "Bread x 3\nTotal: E54\nChange: E46"], ["Soap\n12\n1\n20\n", "Soap x 1\nTotal: E12\nChange: E8"], ["Rice\n85\n2\n170\n", "Rice x 2\nTotal: E170\nChange: E0"]],
    hint: "There is no space between the E and the amount. In Python, an f-string makes that easy.",
  },
  bonus: [
    { id: "arrival", title: "When does the bus arrive?", prompt: "Read the hour and minute a bus leaves, on one line, then on the next line how many minutes the trip takes. Print the hour and minute it arrives, on a 24-hour clock.\n\nA bus that leaves at `22 45` and takes `90` minutes arrives at `0 15` the next day.", tests: [["22 45\n90\n", "0 15"], ["8 30\n45\n", "9 15"], ["6 0\n1440\n", "6 0"], ["23 59\n1\n", "0 0"]], hint: "Turn the leaving time into minutes since midnight. A day has 1440 minutes, and % can wrap around." },
    { id: "digits", title: "Add up the digits", prompt: "Read a whole number with exactly four digits. Print the sum of its digits. `4826` gives `20`.", tests: [["4826\n", "20"], ["1000\n", "1"], ["9999\n", "36"]], hint: "You did this with 7384. Take off one digit at a time." },
  ],
};
