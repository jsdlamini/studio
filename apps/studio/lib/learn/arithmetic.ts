import { cppMain, r, type Topic } from "./topic";

export const arithmetic: Topic = {
  order: 3,
  ids: ["py-arithmetic", "cpp-arithmetic"],
  titles: ["Arithmetic", "Arithmetic"],
  hints: [
    "// gives the whole part of a division and % gives what is left over.",
    "Dividing two int values drops the decimals. Use double when you need them.",
  ],
  parts: [
    {
      title: "Letting the program calculate",
      python: {
        teach: [
          "Python calculates with `+`, `-`, `*` for times and `/` for divide. Times and divide go first, then plus and minus. Brackets go before everything.",
          "Give each number a name and calculate with the names. Then the program explains itself, and changing one price is changing one line.",
        ],
        example: r`price = 12
bags = 5
delivery = 20
print(price * bags + delivery)
print(price * (bags + delivery))
`,
        quiz: { code: "print(2 + 3 * 4)", options: ["20", "14", "24"], answer: 1, why: "Times goes first: 3 * 4 is 12, plus 2 is 14." },
      },
      cpp: {
        teach: [
          "C++ calculates with `+`, `-`, `*` for times and `/` for divide. Times and divide go first, then plus and minus. Brackets go before everything.",
          "Give each number a name and calculate with the names. Then the program explains itself, and changing one price is changing one line.",
        ],
        example: cppMain(r`int price = 12;
int bags = 5;
int delivery = 20;
std::cout << price * bags + delivery << std::endl;
std::cout << price * (bags + delivery) << std::endl;`),
        quiz: { code: "std::cout << 2 + 3 * 4;", options: ["20", "14", "24"], answer: 1, why: "Times goes first: 3 * 4 is 12, plus 2 is 14." },
      },
      problems: [
        { id: "brackets", old: [9, 8], title: "Brackets first", prompt: "Print the value of `(20 + 30) * 2 - 15`. Let the program do the maths.", prints: "85" },
        { id: "mill", old: [10, 10], title: "The mill's profit", prompt: "A mill buys maize at E12 a bag and sells it at E18 a bag. This week it sold 240 bags. Print the profit.", prints: "1440", hint: "How much does the mill earn on one bag?" },
      ],
    },
    {
      title: "What is left over",
      python: {
        teach: [
          "`//` divides and keeps only the whole part. `%` gives the remainder, which is what is left over. `17 // 5` is 3 and `17 % 5` is 2, because 5 fits into 17 three times with 2 left.",
          "The two work as a pair: how many full boxes, and how many loose items. A useful trick is that `% 10` gives the last digit of a number, and `// 10` removes it.",
        ],
        example: r`sweets = 50
children = 8
print(sweets // children, "each")
print(sweets % children, "left")
print(2026 % 10, 2026 // 10)
`,
        quiz: { code: "print(23 % 7)", options: ["3", "2", "3.28"], answer: 1, why: "7 fits into 23 three times, which is 21. That leaves 2." },
      },
      cpp: {
        teach: [
          "Dividing one `int` by another keeps only the whole part. `%` gives the remainder, which is what is left over. `17 / 5` is 3 and `17 % 5` is 2, because 5 fits into 17 three times with 2 left.",
          "The two work as a pair: how many full boxes, and how many loose items. A useful trick is that `% 10` gives the last digit of a number, and `/ 10` removes it.",
        ],
        example: cppMain(r`int sweets = 50;
int children = 8;
std::cout << sweets / children << " each" << std::endl;
std::cout << sweets % children << " left" << std::endl;
std::cout << 2026 % 10 << " " << 2026 / 10 << std::endl;`),
        quiz: { code: "std::cout << 23 % 7;", options: ["3", "2", "3.28"], answer: 1, why: "7 fits into 23 three times, which is 21. That leaves 2." },
      },
      problems: [
        { id: "eggs", title: "Trays of eggs", prompt: "A farm has 200 eggs, and a tray holds 30. Print how many trays are full and how many eggs are left over, on one line with a space between.", prints: "6 20" },
        { id: "last-digit", title: "Cut off the last digit", prompt: "Store the number `7384` in a variable. Using only maths, print its last digit and then the number without that digit, on one line with a space between.", prints: "4 738", hint: "What does % 10 give you? And what does dividing by 10 and keeping the whole part do?" },
      ],
    },
    {
      title: "Decimals",
      python: {
        teach: [
          "`/` always gives a decimal answer, even for `10 / 2`, which is `5.0`. Use it when the parts can be split further, like money or weight. Use `//` when they cannot, like people or buses.",
          "An average is a sum divided by a count. The sum needs brackets, or only the last number is divided.",
        ],
        example: r`print(7 / 2)
print(7 // 2)
print((4 + 7) / 2)
print(4 + 7 / 2)
`,
        quiz: { code: "print(6 / 3)", options: ["2", "2.0", "0"], answer: 1, why: "The / sign always gives a decimal number, so Python shows 2.0." },
      },
      cpp: {
        teach: [
          "If both numbers are whole, C++ throws the decimals away: `7 / 2` is 3. As soon as **one** of them has decimals, you get the full answer: `7 / 2.0` is 3.5. This surprises almost everyone at first.",
          "An average is a sum divided by a count. The sum needs brackets, or only the last number is divided.",
        ],
        example: cppMain(r`std::cout << 7 / 2 << std::endl;
std::cout << 7 / 2.0 << std::endl;
std::cout << (4 + 7) / 2.0 << std::endl;
std::cout << 4 + 7 / 2.0 << std::endl;`),
        quiz: { code: "double half = 1 / 2;\nstd::cout << half;", options: ["0.5", "0", "1"], answer: 1, why: "1 / 2 is worked out with whole numbers first, which gives 0. Storing it in a double is too late." },
      },
      problems: [
        { id: "average", title: "The average mark", prompt: "A student has the marks 72, 65, 58 and 63. Print the average, with its decimals.", prints: "64.5", hint: "Add all four before you divide. In C++, make sure one of the numbers has decimals." },
        { id: "fahrenheit", title: "A thermometer from abroad", prompt: "An imported thermometer shows 72.5 degrees Fahrenheit. To change that to Celsius, subtract 32, multiply by 5, then divide by 9. Print the temperature in Celsius.", prints: "22.5" },
      ],
    },
  ],
  challenge: {
    id: "cash",
    title: "The cash machine",
    prompt: "A customer takes out **E785**. The machine always gives the biggest notes first. It has notes of 200, 100, 50, 20, 10 and a coin of 5.\n\nPrint how many of each it gives, one per line, like `200: 3`. Work it out in the program, starting from one variable with 785 in it.",
    prints: "200: 3\n100: 1\n50: 1\n20: 1\n10: 1\n5: 1",
    hint: "How many 200s fit into 785? And how much is still to be paid after that? Store that in the same variable, then ask the same question for 100.",
  },
  bonus: [
    { id: "clock", title: "Seconds on the clock", prompt: "A long run took 98765 seconds. Print the whole hours, the whole minutes left after that, and the seconds left after that, on one line with spaces between.", prints: "27 26 5", hint: "One hour is 3600 seconds. What is left after you take out all the full hours?" },
    { id: "reverse", title: "Back to front", prompt: "Store `4826` in a variable. Using only maths, work out the number with its digits in the opposite order, and print it.", prints: "6284", hint: "Take the digits off one at a time with % 10. The last digit must end up worth thousands." },
  ],
};
