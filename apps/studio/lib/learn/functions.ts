import { cppMain, r, type Topic } from "./topic";

export const functions: Topic = {
  order: 10,
  ids: ["py-functions", "cpp-functions"],
  titles: ["Functions", "Functions"],
  hints: [
    "return hands a value back. You still need to call the function and print the result.",
    "Write the function above main, give it a return type, and print what it returns.",
  ],
  parts: [
    {
      title: "Your own instructions",
      python: {
        teach: [
          "A **function** is a named piece of work. `def` describes it, and nothing happens until you **call** it by its name with brackets.",
          "`return` hands the answer back to the place that called it. That is different from `print`, which only shows something on the screen. A returned value can be stored, compared or used in more maths.",
        ],
        example: r`def with_tax(price):
    return price + price * 15 // 100

print(with_tax(200))
total = with_tax(100) + with_tax(300)
print(total)
`,
        quiz: { code: "def f(x):\n    return x + 1\n\nprint(f(f(5)))", options: ["6", "7", "11"], answer: 1, why: "The inner call gives 6, and that goes into the outer call." },
      },
      cpp: {
        teach: [
          "A **function** is a named piece of work. `int square(int x)` says it takes a whole number and gives one back. Write it **above** `main`, and call it by its name with brackets.",
          "`return` hands the answer back to the place that called it. That is different from `std::cout`, which only shows something on the screen. A returned value can be stored, compared or used in more maths.",
        ],
        example: cppMain(r`std::cout << withTax(200) << std::endl;
int total = withTax(100) + withTax(300);
std::cout << total << std::endl;`, ["iostream"], r`int withTax(int price) {
    return price + price * 15 / 100;
}`),
        quiz: { code: "auto f = [](int x) { return x + 1; };\nstd::cout << f(f(5));", options: ["6", "7", "11"], answer: 1, why: "f is a small function here. The inner call gives 6, and that goes into the outer call." },
      },
      problems: [
        {
          id: "double", old: [0, 0], title: "Finish the function", prompt: "Write the function that gives back twice the number it gets. The rest of the program is ready and calls it.",
          tests: [["21\n", "42"], ["-4\n", "-8"], ["0\n", "0"]],
          starter: {
            python: "def double(x):\n    # give back twice x\n    pass\n\nprint(double(int(input())))\n",
            cpp: cppMain("int n;\nstd::cin >> n;\nstd::cout << doubleIt(n) << std::endl;", ["iostream"], "int doubleIt(int x) {\n    // give back twice x\n    return 0;\n}"),
          },
        },
        {
          id: "fare", title: "The taxi fare", prompt: "The first 5 km of a taxi trip cost E15 together, however short the trip is. Every km after that costs E3. Write the function `fare`, which gives back the price for a number of km.",
          tests: [["12\n", "36"], ["5\n", "15"], ["1\n", "15"], ["6\n", "18"]],
          starter: {
            python: "def fare(km):\n    # work out the price and return it\n    pass\n\nprint(fare(int(input())))\n",
            cpp: cppMain("int km;\nstd::cin >> km;\nstd::cout << fare(km) << std::endl;", ["iostream"], "int fare(int km) {\n    // work out the price and return it\n    return 0;\n}"),
          },
        },
      ],
    },
    {
      title: "More inputs, early answers",
      python: {
        teach: [
          "A function can take several values: `def area(length, width):`. They arrive in the order you give them.",
          "`return` also **ends** the function at once. That makes searching simple: as soon as you know the answer, return it. After the loop, return the answer for \"nothing found\".",
        ],
        example: r`def has_big(marks, limit):
    for m in marks:
        if m > limit:
            return True
    return False

print(has_big([40, 95, 60], 90))
print(has_big([40, 60], 90))
`,
        quiz: { code: 'def f(n):\n    if n > 0:\n        return "plus"\n    return "other"\n\nprint(f(3))', options: ["plus and other", "plus", "other"], answer: 1, why: "The first return ends the function, so the last line is never reached." },
      },
      cpp: {
        teach: [
          "A function can take several values: `int area(int length, int width)`. They arrive in the order you give them.",
          "`return` also **ends** the function at once. That makes searching simple: as soon as you know the answer, return it. After the loop, return the answer for \"nothing found\".",
          "A function that answers yes or no has the type `bool`.",
        ],
        example: cppMain(r`std::cout << hasBig({40, 95, 60}, 90) << std::endl;
std::cout << hasBig({40, 60}, 90) << std::endl;`, ["iostream", "vector"], r`bool hasBig(std::vector<int> marks, int limit) {
    for (int m : marks) {
        if (m > limit) return true;
    }
    return false;
}`),
        quiz: { code: 'auto f = [](int n) {\n    if (n > 0) return "plus";\n    return "other";\n};\nstd::cout << f(3);', options: ["plusother", "plus", "other"], answer: 1, why: "The first return ends the function, so the last line is never reached." },
      },
      problems: [
        {
          id: "biggest", title: "The biggest of three", prompt: "Write the function `biggest`, which gives back the largest of three numbers. Do it with `if`, not with a built-in maximum.",
          tests: [["4 9 2\n", "9"], ["-5 -1 -3\n", "-1"], ["7 7 3\n", "7"], ["1 2 3\n", "3"]],
          starter: {
            python: "def biggest(a, b, c):\n    # return the largest of the three\n    pass\n\na, b, c = map(int, input().split())\nprint(biggest(a, b, c))\n",
            cpp: cppMain("int a, b, c;\nstd::cin >> a >> b >> c;\nstd::cout << biggest(a, b, c) << std::endl;", ["iostream"], "int biggest(int a, int b, int c) {\n    // return the largest of the three\n    return 0;\n}"),
          },
        },
        { id: "prime", title: "Is it prime?", prompt: "A prime number is larger than 1 and can be divided only by 1 and by itself. Write a function that gives back whether a number is prime. Then read a number and print `Prime` or `Not prime`.", tests: [["7\n", "Prime"], ["9\n", "Not prime"], ["1\n", "Not prime"], ["2\n", "Prime"], ["97\n", "Prime"]], hint: "Try to divide by 2, 3, 4 and so on. As soon as one fits, you know the answer. What about 1?" },
      ],
    },
    {
      title: "Building with functions",
      python: {
        teach: [
          "Functions can call other functions. This is how large programs stay readable: each one does a small job with a clear name, and the main part reads almost like a sentence.",
          "Variables made inside a function exist only there. Two functions can both use `total` without disturbing each other.",
        ],
        example: r`def average(marks):
    return sum(marks) / len(marks)

def report(name, marks):
    if average(marks) >= 50:
        return f"{name} passed"
    return f"{name} must try again"

print(report("Musa", [45, 70, 62]))
`,
        quiz: { code: "x = 1\ndef f():\n    x = 5\n    return x\n\nf()\nprint(x)", options: ["5", "1", "6"], answer: 1, why: "The x inside the function is another variable. The one outside is still 1." },
      },
      cpp: {
        teach: [
          "Functions can call other functions. This is how large programs stay readable: each one does a small job with a clear name, and `main` reads almost like a sentence.",
          "Variables made inside a function exist only there. A function also gets a **copy** of each value, so changing it inside does not change the original.",
        ],
        example: cppMain(r`std::cout << report("Musa", 45, 70) << std::endl;`, ["iostream", "string"], r`int average(int a, int b) {
    return (a + b) / 2;
}

std::string report(std::string name, int a, int b) {
    if (average(a, b) >= 50) return name + " passed";
    return name + " must try again";
}`),
        quiz: { code: "int x = 1;\nauto f = [](int x) { x = 5; return x; };\nf(x);\nstd::cout << x;", options: ["5", "1", "6"], answer: 1, why: "The function changed its own copy. The x outside is still 1." },
      },
      problems: [
        { id: "count-primes", title: "How many primes?", prompt: "Read a number n and print how many prime numbers there are from 1 to n. Use your function from the last challenge inside another one.", tests: [["10\n", "4"], ["1\n", "0"], ["100\n", "25"], ["2\n", "1"]] },
        { id: "drop-lowest", title: "Forgive the worst test", prompt: "A kind lecturer drops each student's lowest mark. The first line says how many marks there are, and the second line has them.\n\nWrite a function that leaves out **one** lowest mark and gives back the average of the others, as a whole number with the decimals dropped. Print it.", tests: [["4\n60 35 70 81\n", "70"], ["3\n50 50 50\n", "50"], ["2\n10 90\n", "90"]], hint: "You do not need to remove anything from the list. What is the sum without the lowest mark?" },
      ],
    },
  ],
  challenge: {
    id: "reports",
    title: "Report cards",
    prompt: "The first line says how many students there are. Each of the next lines has a name and three marks.\n\nFor each student print the name, the average as a whole number with the decimals dropped, and a word: `Excellent` from 75, `Pass` from 50, and `Fail` below that. At the end, print the student with the highest average, like `Best: Anna`. There are no ties.\n\nGive the average and the word each their own function.",
    tests: [["3\nMusa 45 70 62\nAnna 88 75 91\nBen 30 41 52\n", "Musa 59 Pass\nAnna 84 Excellent\nBen 41 Fail\nBest: Anna"], ["1\nZodwa 50 50 50\n", "Zodwa 50 Pass\nBest: Zodwa"], ["2\nTom 0 0 10\nSihle 75 75 75\n", "Tom 3 Fail\nSihle 75 Excellent\nBest: Sihle"]],
    hint: "Write and try the average function first. When it works, add the next one.",
  },
  bonus: [
    { id: "climb", title: "Ways up the stairs", prompt: "A child climbs stairs, one or two steps at a time. For 3 steps there are 3 ways: 1+1+1, 1+2 and 2+1. Read the number of steps and print how many ways there are.\n\nA function is allowed to call **itself** with a smaller number. That is called recursion.", tests: [["3\n", "3"], ["1\n", "1"], ["5\n", "8"], ["20\n", "10946"]], hint: "Think about the last move. The child came from one step below or from two steps below. And which small cases do you know without calculating?" },
    { id: "caesar", title: "A secret message", prompt: "Julius Caesar hid his messages by moving each letter along the alphabet. With a shift of 3, `a` becomes `d`, and `x` goes round to `a`.\n\nRead a word in small letters and a shift from 0 to 25, on one line. Print the secret word. Give one letter its own function.", tests: [["hello 3\n", "khoor"], ["xyz 3\n", "abc"], ["code 0\n", "code"], ["zebra 25\n", "ydaqz"]], hint: "Turn the letter into a number from 0 to 25, add the shift, and use % 26 to go round. In Python, ord and chr help. In C++, a char is already a number." },
  ],
};
