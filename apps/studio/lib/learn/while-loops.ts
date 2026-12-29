import { cppMain, r, type Topic } from "./topic";

export const whileLoops: Topic = {
  order: 7,
  ids: ["py-while", "cpp-while"],
  titles: ["While Loops", "While Loops"],
  hints: [
    "Three parts: a starting value, a condition, and a line that changes the value each time.",
    "Three parts: a starting value, a condition, and a line that changes the value each time.",
  ],
  parts: [
    {
      title: "As long as it is true",
      python: {
        teach: [
          "Use `for` when you know how many times. Use `while` when you only know **when to stop**.",
          "Before each turn, Python checks the condition. Something inside the loop must change it, or the loop never ends. If your program is stopped for running too long, look there first.",
        ],
        example: r`water = 100
days = 0
while water > 0:
    water -= 30
    days += 1
print("Empty after", days, "days")
`,
        quiz: { code: "n = 1\nwhile n < 20:\n    n = n * 3\nprint(n)", options: ["9", "27", "18"], answer: 1, why: "9 is still below 20, so it goes round once more." },
      },
      cpp: {
        teach: [
          "Use `for` when you know how many times. Use `while` when you only know **when to stop**.",
          "Before each turn, C++ checks the condition. Something inside the loop must change it, or the loop never ends. If your program is stopped for running too long, look there first.",
        ],
        example: cppMain(r`int water = 100;
int days = 0;
while (water > 0) {
    water -= 30;
    days++;
}
std::cout << "Empty after " << days << " days" << std::endl;`),
        quiz: { code: "int n = 1;\nwhile (n < 20) n = n * 3;\nstd::cout << n;", options: ["9", "27", "18"], answer: 1, why: "9 is still below 20, so it goes round once more." },
      },
      problems: [
        { id: "countdown", old: [2, 2], title: "Countdown", prompt: "Read a number. Use `while` to count down from it to 1, one number per line.", tests: [["10\n", "10\n9\n8\n7\n6\n5\n4\n3\n2\n1"], ["3\n", "3\n2\n1"]] },
        { id: "saving", title: "Saving for a phone", prompt: "Read three numbers on one line: the money you have, what you save each month, and the price of a phone. Print how many months you must save before you can buy it.", tests: [["100 30 250\n", "5"], ["500 50 400\n", "0"], ["0 100 300\n", "3"]], hint: "If you already have enough, the loop should not run at all." },
      ],
    },
    {
      title: "Until something happens",
      python: {
        teach: [
          "Sometimes the input says when to stop: \"keep reading until you see 0\". Read the first value **before** the loop, and the next one at the **end** of the loop.",
          "Then the condition always looks at a fresh value, and the stop value itself is never used.",
        ],
        example: r`word = input()
count = 0
while word != "end":
    count += 1
    word = input()
print(count, "words")
`,
        stdin: "goat\ncow\nhen\nend\n",
        quiz: { code: "n = 5\nwhile n != 0:\n    n = n - 1\nprint(n)", options: ["1", "0", "5"], answer: 1, why: "The loop ends when n is 0, and that is the value it still has afterwards." },
      },
      cpp: {
        teach: [
          "Sometimes the input says when to stop: \"keep reading until you see 0\". Read the first value **before** the loop, and the next one at the **end** of the loop.",
          "Then the condition always looks at a fresh value, and the stop value itself is never used.",
        ],
        example: cppMain(r`std::string word;
int count = 0;
std::cin >> word;
while (word != "end") {
    count++;
    std::cin >> word;
}
std::cout << count << " words" << std::endl;`, ["iostream", "string"]),
        stdin: "goat\ncow\nhen\nend\n",
        quiz: { code: "int n = 5;\nwhile (n != 0) n = n - 1;\nstd::cout << n;", options: ["1", "0", "5"], answer: 1, why: "The loop ends when n is 0, and that is the value it still has afterwards." },
      },
      problems: [
        { id: "until-zero", title: "Add until zero", prompt: "Read whole numbers, one per line, until you read `0`. Print the sum of the numbers.", tests: [["5\n8\n2\n0\n", "15"], ["0\n", "0"], ["-4\n10\n0\n", "6"]] },
        { id: "pin", title: "Wrong PIN", prompt: "The first line is the correct PIN. After it come the PINs that someone tries, one per line, until the correct one. Print how many **wrong** tries there were.", tests: [["4821\n1111\n4281\n4821\n", "2"], ["0070\n0070\n", "0"], ["0070\n70\n0070\n", "1"]], hint: "Is 0070 the same as 70? A PIN is not a number you calculate with, so read it as text." },
      ],
    },
    {
      title: "Taking a number apart",
      python: {
        teach: [
          "`n % 10` is the last digit and `n // 10` removes it. In a loop, that takes any number apart, however long it is. The loop ends when nothing is left: `while n > 0`.",
          "Follow a loop on paper when it surprises you. Write a column for each variable and a line for each turn. It feels slow, but it finds the mistake.",
        ],
        example: r`n = int(input())
while n > 0:
    print("digit", n % 10, "still to do", n // 10)
    n = n // 10
`,
        stdin: "507\n",
        quiz: { code: "n = 1234\ncount = 0\nwhile n > 0:\n    n = n // 10\n    count += 1\nprint(count)", options: ["1234", "4", "10"], answer: 1, why: "Each turn removes one digit, so it counts the digits." },
      },
      cpp: {
        teach: [
          "`n % 10` is the last digit and `n / 10` removes it. In a loop, that takes any number apart, however long it is. The loop ends when nothing is left: `while (n > 0)`.",
          "Follow a loop on paper when it surprises you. Write a column for each variable and a line for each turn. It feels slow, but it finds the mistake.",
        ],
        example: cppMain(r`int n;
std::cin >> n;
while (n > 0) {
    std::cout << "digit " << n % 10 << " still to do " << n / 10 << std::endl;
    n = n / 10;
}`),
        stdin: "507\n",
        quiz: { code: "int n = 1234, count = 0;\nwhile (n > 0) {\n    n = n / 10;\n    count++;\n}\nstd::cout << count;", options: ["1234", "4", "10"], answer: 1, why: "Each turn removes one digit, so it counts the digits." },
      },
      problems: [
        { id: "digit-sum", title: "Digits of any number", prompt: "Read a whole number of any length. Use a loop to print the sum of its digits.", tests: [["4826\n", "20"], ["7\n", "7"], ["900000001\n", "10"]] },
        { id: "collatz", title: "The path down to 1", prompt: "Start with a number. If it is even, halve it. If it is odd, multiply it by 3 and add 1. Do this again and again until you reach 1. Nobody has ever proved that this always works!\n\nRead the number and print how many steps it takes. From 6 it goes 3, 10, 5, 16, 8, 4, 2, 1, which is `8` steps.", tests: [["6\n", "8"], ["1\n", "0"], ["27\n", "111"]], hint: "Change the number once in each turn. If you use two separate ifs, the second may act on the number you just changed." },
      ],
    },
  ],
  challenge: {
    id: "guess",
    title: "Guess the number",
    prompt: "Build the brain of a guessing game. The first line is the secret number. After it come the player's guesses, one per line, until the player finds it.\n\nFor each wrong guess print `Too low` or `Too high`. When the guess is right, print how many guesses it took, like `Correct in 4`.",
    tests: [["42\n50\n25\n40\n42\n", "Too high\nToo low\nToo low\nCorrect in 4"], ["7\n7\n", "Correct in 1"], ["100\n99\n101\n100\n", "Too low\nToo high\nCorrect in 3"]],
    hint: "Read the first guess before the loop. The right guess counts too.",
  },
  bonus: [
    { id: "gcd", title: "The biggest square tile", prompt: "A floor is a whole number of units long and wide. You want to cover it with square tiles, all the same size, without cutting any. Read the length and width, on one line, and print the side of the **biggest** tile that works.\n\nThe floors can be very large, so trying every size may be too slow. Here is a faster way, more than 2000 years old: replace the larger number by what is left when you divide it by the smaller one, and repeat.", tests: [["48 18\n", "6"], ["17 5\n", "1"], ["1000000000 999999999\n", "1"], ["250 1000\n", "250"]], hint: "Stop when one of the two numbers is 0. What is the other one then?" },
    { id: "binary", title: "The computer's own numbers", prompt: "Computers count with only 0 and 1. To change a number to binary, divide by 2 again and again and write down the remainders. The **last** remainder comes first.\n\nRead a whole number and print it in binary. Do it yourself, without a built-in converter.", tests: [["10\n", "1010"], ["0\n", "0"], ["255\n", "11111111"], ["1\n", "1"]], hint: "Build the answer as text, adding each new digit at the front. What should happen for 0?" },
  ],
};
