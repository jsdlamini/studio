import { cppMain, r, type Topic } from "./topic";

export const fizzbuzz: Topic = {
  order: 12,
  ids: ["py-fizzbuzz", "cpp-fizzbuzz"],
  titles: ["Challenge: FizzBuzz", "Challenge: FizzBuzz"],
  hints: ["Test the \"both\" case before the single cases. Why does the order matter?", "Test the \"both\" case before the single cases. Why does the order matter?"],
  parts: [
    {
      title: "Rules inside a loop",
      python: {
        teach: [
          "Most real programs are a loop with decisions inside: look at each thing, and do what the rules say. You know both parts already.",
          "`n % 3 == 0` asks whether 3 divides n. When one number can match several rules, test the case where **both** are true first. Otherwise a simpler rule catches it.",
        ],
        example: r`for n in range(1, 13):
    if n % 6 == 0:
        print(n, "two and three")
    elif n % 2 == 0:
        print(n, "two")
    elif n % 3 == 0:
        print(n, "three")
`,
        quiz: { code: 'n = 15\nif n % 3 == 0:\n    print("Fizz")\nelif n % 15 == 0:\n    print("FizzBuzz")', options: ["FizzBuzz", "Fizz", "Fizz and FizzBuzz"], answer: 1, why: "15 matches the first rule, so the second is never checked." },
      },
      cpp: {
        teach: [
          "Most real programs are a loop with decisions inside: look at each thing, and do what the rules say. You know both parts already.",
          "`n % 3 == 0` asks whether 3 divides n. When one number can match several rules, test the case where **both** are true first. Otherwise a simpler rule catches it.",
        ],
        example: cppMain(r`for (int n = 1; n <= 12; n++) {
    if (n % 6 == 0) std::cout << n << " two and three" << std::endl;
    else if (n % 2 == 0) std::cout << n << " two" << std::endl;
    else if (n % 3 == 0) std::cout << n << " three" << std::endl;
}`),
        quiz: { code: 'int n = 15;\nif (n % 3 == 0) std::cout << "Fizz";\nelse if (n % 15 == 0) std::cout << "FizzBuzz";', options: ["FizzBuzz", "Fizz", "FizzFizzBuzz"], answer: 1, why: "15 matches the first rule, so the second is never checked." },
      },
      problems: [
        { id: "threes", old: [6, 5], title: "Only the threes", prompt: "Read a number n. Go through 1 to n and print only the multiples of 3, one per line.", tests: [["12\n", "3\n6\n9\n12"], ["5\n", "3"], ["10\n", "3\n6\n9"]] },
        { id: "fizz", old: [0, 0], title: "FizzBuzz", prompt: "This question is asked in job interviews all over the world. Read a number n. For each number from 1 to n print `Fizz` if 3 divides it, `Buzz` if 5 divides it, `FizzBuzz` if both do, and otherwise the number.", tests: [["15\n", "1\n2\nFizz\n4\nBuzz\nFizz\n7\n8\nFizz\nBuzz\n11\nFizz\n13\n14\nFizzBuzz"], ["3\n", "1\n2\nFizz"], ["1\n", "1"]] },
      ],
    },
    {
      title: "Breaking a problem up",
      python: {
        teach: [
          "When a problem looks too big, do not start typing. Write the steps in your own words first, then solve the smallest step and test it.",
          "Ask what you would do by hand. For primes: \"take each number, and try to divide it by the smaller ones\". That sentence is already two loops, or a loop and a function.",
        ],
        example: r`def is_square(n):
    for i in range(1, n + 1):
        if i * i == n:
            return True
    return False

for n in range(1, 30):
    if is_square(n):
        print(n)
`,
        quiz: { code: "found = 0\nfor n in range(1, 11):\n    if n % 2 == 0 and n % 3 == 0:\n        found += 1\nprint(found)", options: ["6", "1", "2"], answer: 1, why: "Up to 10, only 6 can be divided by both 2 and 3." },
      },
      cpp: {
        teach: [
          "When a problem looks too big, do not start typing. Write the steps in your own words first, then solve the smallest step and test it.",
          "Ask what you would do by hand. For primes: \"take each number, and try to divide it by the smaller ones\". That sentence is already two loops, or a loop and a function.",
        ],
        example: cppMain(r`for (int n = 1; n < 30; n++) {
    if (isSquare(n)) std::cout << n << std::endl;
}`, ["iostream"], r`bool isSquare(int n) {
    for (int i = 1; i <= n; i++) {
        if (i * i == n) return true;
    }
    return false;
}`),
        quiz: { code: "int found = 0;\nfor (int n = 1; n <= 10; n++)\n    if (n % 2 == 0 && n % 3 == 0) found++;\nstd::cout << found;", options: ["6", "1", "2"], answer: 1, why: "Up to 10, only 6 can be divided by both 2 and 3." },
      },
      problems: [
        { id: "multiples", old: [12, 12], title: "Threes and fives", prompt: "Read a number n. Print the sum of all numbers from 1 to n that can be divided by 3 **or** by 5. A number that can be divided by both counts once.", tests: [["100\n", "2418"], ["10\n", "33"], ["2\n", "0"]] },
        { id: "primes", old: [11, 11], title: "All the primes", prompt: "Read a number n and print all the prime numbers up to n, one per line.", tests: [["20\n", "2\n3\n5\n7\n11\n13\n17\n19"], ["2\n", "2"], ["30\n", "2\n3\n5\n7\n11\n13\n17\n19\n23\n29"]] },
      ],
    },
    {
      title: "Strange cases",
      python: {
        teach: [
          "A program that works for one example is not finished. Ask what happens at the edges: the smallest input, the largest, two equal values, nothing at all. Most real faults hide there.",
          "Before you press Check, try your program with an input of your own that could break it. `word[::-1]` turns a word around, which is useful in the next challenge.",
        ],
        example: r`word = input()
print(word[::-1])
print(word[0], word[-1], len(word))
`,
        stdin: "kombi\n",
        quiz: { code: 'w = "level"\nprint(w == w[::-1])', options: ["level", "True", "False"], answer: 1, why: "Turned around it is the same word, so the comparison is true." },
      },
      cpp: {
        teach: [
          "A program that works for one example is not finished. Ask what happens at the edges: the smallest input, the largest, two equal values, nothing at all. Most real faults hide there.",
          "Before you press Check, try your program with an input of your own that could break it. A string works like an array of letters: `word[0]` is the first and `word.size()` is the length.",
        ],
        example: cppMain(r`std::string word;
std::cin >> word;
for (int i = word.size() - 1; i >= 0; i--) std::cout << word[i];
std::cout << std::endl;
std::cout << word[0] << " " << word.size() << std::endl;`, ["iostream", "string"]),
        stdin: "kombi\n",
        quiz: { code: 'std::string w = "level";\nstd::cout << (w[0] == w[w.size() - 1]);', options: ["level", "1", "0"], answer: 1, why: "The first and last letters are both l, and C++ prints true as 1." },
      },
      problems: [
        { id: "own-rules", title: "FizzBuzz with your own rules", prompt: "Read three numbers on one line: n, a and b. Go from 1 to n. Print `Fizz` if a divides the number, `Buzz` if b does, `FizzBuzz` if both do, and otherwise the number.", tests: [["6 2 3\n", "1\nFizz\nBuzz\nFizz\n5\nFizzBuzz"], ["4 4 4\n", "1\n2\n3\nFizzBuzz"], ["3 5 7\n", "1\n2\n3"], ["8 2 4\n", "1\nFizz\n3\nFizzBuzz\n5\nFizz\n7\nFizzBuzz"]], hint: "Do not multiply a and b to find the both case. Why does that fail for 2 and 4?" },
        { id: "palindrome", title: "The same both ways", prompt: "Read one line of text. Print `Yes` if it reads the same forwards and backwards when you ignore spaces and capitals, and `No` if not.\n\n`Never odd or even` gives `Yes`.", tests: [["Never odd or even\n", "Yes"], ["Hello\n", "No"], ["A\n", "Yes"], ["Was it a car or a cat I saw\n", "Yes"]], hint: "First build a clean version of the text: small letters, no spaces. Then compare." },
      ],
    },
  ],
  challenge: {
    id: "clashes",
    title: "The exam timetable",
    prompt: "The exams office needs to know which exams overlap. The first line says how many exams there are. Each of the next lines has a name, a starting hour and an ending hour.\n\nTwo exams clash if they share any time. If one ends at 11 and the next starts at 11, they do **not** clash. Print each pair that clashes, like `Maths Art`, with the exam that was given first coming first. If there are none, print `No clashes`.",
    tests: [["4\nMaths 9 11\nArt 10 12\nBiology 11 13\nMusic 14 15\n", "Maths Art\nArt Biology"], ["2\nA 8 9\nB 9 10\n", "No clashes"], ["3\nX 8 17\nY 9 10\nZ 12 13\n", "X Y\nX Z"], ["1\nSolo 9 10\n", "No clashes"]],
    hint: "Draw two exams on a line. When do they not touch? Turning that around gives the rule. For the pairs, compare each exam with the ones after it.",
  },
  bonus: [
    { id: "squeeze", title: "Squeeze the text", prompt: "Files are made smaller by not repeating things. Read a word and replace each run of the same letter by the letter and the length of the run. `aaabcc` becomes `a3b1c2`.", tests: [["aaabcc\n", "a3b1c2"], ["x\n", "x1"], ["aabbaa\n", "a2b2a2"], ["zzzzzzzzzzzz\n", "z12"]], hint: "When do you know a run has ended? Do not forget the last one." },
    { id: "robot", title: "The robot in the field", prompt: "A robot stands at position `0 0` and looks north. It gets one line of commands: `F` is one step forward, `L` a quarter turn left, and `R` a quarter turn right. North adds to the second number, and east adds to the first.\n\nPrint where the robot ends, and then the number of **different** places it stood on, the start included. Put both on one line, like `2 2 5`.", tests: [["FFRFF\n", "2 2 5"], ["FRFRFRFR\n", "0 0 4"], ["L\n", "0 0 1"], ["FLLF\n", "0 0 2"]], hint: "Give the four directions the numbers 0 to 3, so a turn is adding or subtracting 1 and % 4. For the places, use something that keeps each value only once." },
  ],
};
