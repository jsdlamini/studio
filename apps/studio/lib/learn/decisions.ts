import { cppMain, r, type Topic } from "./topic";

export const decisions: Topic = {
  order: 5,
  ids: ["py-if", "cpp-if"],
  titles: ["If / Elif / Else", "If / Else If / Else"],
  hints: [
    "End the if line with a colon and indent the line below it. Which condition should be checked first?",
    "Put the condition in round brackets and use == to compare. Which condition should come first?",
  ],
  parts: [
    {
      title: "Two roads",
      python: {
        teach: [
          "`if` runs some lines only when a condition is true. `else` is for every other case. Exactly one of the two happens.",
          "The line ends with a colon, and the lines that belong to it are **indented** with four spaces. That is how Python knows where the choice ends.",
          "Compare with `<`, `>`, `<=`, `>=`, `==` for equal and `!=` for not equal. One `=` stores a value, two compare.",
        ],
        example: r`age = int(input())
if age >= 18:
    print("You can vote.")
else:
    print("Not yet.")
print("Thank you.")
`,
        stdin: "17\n",
        quiz: { code: 'n = 10\nif n > 10:\n    print("big")\nelse:\n    print("small")', options: ["big", "small", "Nothing"], answer: 1, why: "10 is not more than 10. Use >= when the limit itself should count." },
      },
      cpp: {
        teach: [
          "`if` runs a block only when a condition is true. `else` is for every other case. Exactly one of the two happens.",
          "The condition goes in round brackets, and each block goes in curly brackets.",
          "Compare with `<`, `>`, `<=`, `>=`, `==` for equal and `!=` for not equal. One `=` stores a value, two compare. C++ accepts `if (a = 5)` without an error, but it is almost never what you mean.",
        ],
        example: cppMain(r`int age;
std::cin >> age;
if (age >= 18) {
    std::cout << "You can vote." << std::endl;
} else {
    std::cout << "Not yet." << std::endl;
}
std::cout << "Thank you." << std::endl;`),
        stdin: "17\n",
        quiz: { code: 'int n = 10;\nif (n > 10) {\n    std::cout << "big";\n} else {\n    std::cout << "small";\n}', options: ["big", "small", "Nothing"], answer: 1, why: "10 is not more than 10. Use >= when the limit itself should count." },
      },
      problems: [
        { id: "rain", old: [0, 0], title: "Is it a dry year?", prompt: "Read the year's rainfall in millimetres. Print `Drought risk` if it is below 500, otherwise `Normal`.", tests: [["420\n", "Drought risk"], ["620\n", "Normal"], ["500\n", "Normal"]] },
        { id: "even", old: [7, 7], title: "Even or odd", prompt: "Read a whole number. Print `Even` or `Odd`.", tests: [["7\n", "Odd"], ["10\n", "Even"], ["0\n", "Even"]], hint: "What is left over when you divide an even number by 2?" },
      ],
    },
    {
      title: "Many roads",
      python: {
        teach: [
          "`elif` means \"otherwise, if\". Python checks the conditions from the top and takes the **first** one that is true. It skips the rest.",
          "So the order matters. If you ask \"more than 20?\" before \"more than 30?\", then 35 stops at the first question. Start with the strictest condition.",
        ],
        example: r`speed = int(input())
if speed > 120:
    print("Heavy fine")
elif speed > 80:
    print("Fine")
else:
    print("Safe")
`,
        stdin: "95\n",
        quiz: { code: 'x = 50\nif x > 10:\n    print("A")\nelif x > 40:\n    print("B")\nelse:\n    print("C")', options: ["B", "A", "A and B"], answer: 1, why: "The first true condition wins, so B is never reached." },
      },
      cpp: {
        teach: [
          "`else if` adds more conditions. C++ checks them from the top and takes the **first** one that is true. It skips the rest.",
          "So the order matters. If you ask \"more than 20?\" before \"more than 30?\", then 35 stops at the first question. Start with the strictest condition.",
        ],
        example: cppMain(r`int speed;
std::cin >> speed;
if (speed > 120) {
    std::cout << "Heavy fine" << std::endl;
} else if (speed > 80) {
    std::cout << "Fine" << std::endl;
} else {
    std::cout << "Safe" << std::endl;
}`),
        stdin: "95\n",
        quiz: { code: 'int x = 50;\nif (x > 10) std::cout << "A";\nelse if (x > 40) std::cout << "B";\nelse std::cout << "C";', options: ["B", "A", "AB"], answer: 1, why: "The first true condition wins, so B is never reached." },
      },
      problems: [
        { id: "weather", old: [5, 5], title: "What to wear", prompt: "Read the temperature. Print `Hot` if it is above 30, `Warm` if it is above 20, and `Cool` otherwise.", tests: [["15\n", "Cool"], ["35\n", "Hot"], ["30\n", "Warm"], ["21\n", "Warm"]] },
        { id: "symbol", title: "From mark to symbol", prompt: "Read a mark out of 100. 80 and above is an `A`, 70 and above a `B`, 60 and above a `C`, 50 and above a `D`. Anything lower is an `F`. Print the symbol.", tests: [["73\n", "B"], ["80\n", "A"], ["50\n", "D"], ["49\n", "F"], ["69\n", "C"]] },
      ],
    },
    {
      title: "Joining conditions",
      python: {
        teach: [
          "`and` needs both sides to be true. `or` needs at least one. `not` turns true into false.",
          "When you mix them, use brackets to show what belongs together: `(member or age < 12) and seats > 0`. Without brackets, `and` is worked out before `or`.",
        ],
        example: r`age, member = input().split()
age = int(age)
if member == "yes" or age < 12:
    print("Free entry")
else:
    print("Pay E20")
`,
        stdin: "30 yes\n",
        quiz: { code: "a = True\nb = False\nprint(a and not b)", options: ["False", "True", "An error"], answer: 1, why: "not b is True, and both sides are then true." },
      },
      cpp: {
        teach: [
          "`&&` means and: both sides must be true. `||` means or: at least one. `!` means not.",
          "When you mix them, use brackets to show what belongs together: `(member || age < 12) && seats > 0`. Without brackets, `&&` is worked out before `||`.",
        ],
        example: cppMain(r`int age;
std::string member;
std::cin >> age >> member;
if (member == "yes" || age < 12) {
    std::cout << "Free entry" << std::endl;
} else {
    std::cout << "Pay E20" << std::endl;
}`, ["iostream", "string"]),
        stdin: "30 yes\n",
        quiz: { code: "bool a = true;\nbool b = false;\nstd::cout << (a && !b);", options: ["0", "1", "true"], answer: 1, why: "Both sides are true, and C++ prints true as 1." },
      },
      problems: [
        { id: "loan", old: [11, 11], title: "The loan desk", prompt: "A bank gives a loan only if the income is at least 3000 **and** the credit score is at least 600. Read the income and the score, on one line. Print `Approved` or `Denied`.", tests: [["4200 580\n", "Denied"], ["3000 600\n", "Approved"], ["2999 800\n", "Denied"]] },
        { id: "leap", title: "Leap years", prompt: "A year is a leap year if it can be divided by 4. But years that can be divided by 100 are not, unless they can also be divided by 400. Read a year and print `Leap` or `Not leap`.", tests: [["2028\n", "Leap"], ["1900\n", "Not leap"], ["2000\n", "Leap"], ["2027\n", "Not leap"]], hint: "Which of the three rules is the strictest? Test it first, or join them with and / or." },
      ],
    },
  ],
  challenge: {
    id: "electricity",
    title: "The electricity bill",
    prompt: "Electricity costs more the more you use. The first 100 units cost E2 each. The **next** 200 units cost E3 each. Every unit after that costs E5.\n\nIf the bill comes to **more than** E1000, a levy of E50 is added.\n\nRead the units used and print the amount to pay. For 250 units, 100 cost E2 and 150 cost E3, so the bill is `650`.",
    tests: [["250\n", "650"], ["80\n", "160"], ["300\n", "800"], ["340\n", "1000"], ["500\n", "1850"]],
    hint: "Someone who uses 250 units still pays the low price for the first 100. What do the first 300 units cost together?",
  },
  bonus: [
    { id: "triangle", title: "Which triangle?", prompt: "Read three side lengths, on one line. Two sides together must be longer than the third, whichever two you pick. If not, print `Not a triangle`.\n\nOtherwise print `Equilateral` if all sides are equal, `Isosceles` if exactly two are, and `Scalene` if none are.", tests: [["3 4 5\n", "Scalene"], ["5 5 5\n", "Equilateral"], ["5 8 5\n", "Isosceles"], ["1 2 9\n", "Not a triangle"], ["2 4 2\n", "Not a triangle"]] },
    { id: "tomorrow", title: "What is the date tomorrow?", prompt: "Read a date as day, month and year, on one line. Print the date of the next day in the same way. Think about the ends of months, the end of the year, and leap years.", tests: [["28 2 2028\n", "29 2 2028"], ["28 2 2027\n", "1 3 2027"], ["31 12 2026\n", "1 1 2027"], ["30 4 2026\n", "1 5 2026"], ["14 6 2026\n", "15 6 2026"]], hint: "First work out how many days this month has. After that, only three things can happen." },
  ],
};
