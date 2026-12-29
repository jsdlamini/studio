import { cppMain, r, type Topic } from "./topic";

export const variables: Topic = {
  order: 2,
  ids: ["py-vars", "cpp-vars"],
  titles: ["Variables & Types", "Variables & Types"],
  hints: [
    "Create the variable on one line, then print its name without quotes on the next.",
    "Write the type, the name, then the value: int age = 21;",
  ],
  parts: [
    {
      title: "Giving a value a name",
      python: {
        teach: [
          "A **variable** is a name for a value, so the program can remember it. You make one with `name = value`.",
          "Use the name without quotes to get the value back. With quotes, Python shows the name itself.",
          "Pick names that say what the value is. `price` tells you more than `p` when you read your program next week.",
        ],
        example: r`town = "Siteki"
people = 6152
print(town, people)
print("people")
`,
        quiz: { code: 'age = 21\nprint("age")', options: ["21", "age", "Nothing"], answer: 1, why: 'The quotes make it plain text. Without them, print(age) would show 21.' },
      },
      cpp: {
        teach: [
          "A **variable** is a name for a value, so the program can remember it. In C++ you also say what kind of value it is: `int age = 21;`.",
          "`int` is a whole number, `double` is a number with decimals, and `std::string` is text (it needs `#include <string>`).",
          "Use the name without quotes to get the value back. `std::cout` adds no spaces, so print `\" \"` between two values.",
        ],
        example: cppMain(r`std::string town = "Siteki";
int people = 6152;
std::cout << town << " " << people << std::endl;
std::cout << "people" << std::endl;`, ["iostream", "string"]),
        quiz: { code: 'int age = 21;\nstd::cout << "age";', options: ["21", "age", "Nothing"], answer: 1, why: "The quotes make it plain text. Without them, it would show 21." },
      },
      problems: [
        { id: "age", old: [0, 0], title: "Remember an age", prompt: "Make a variable called `age` with the value 21, and print it.", prints: "21" },
        { id: "harvest", old: [3, 3], title: "Two facts about the harvest", prompt: "Make a variable `maize_yield` with the value 3.5 and a variable `farmers` with the value 120. Print both on one line, the yield first, with a space between.", prints: "3.5 120" },
      ],
    },
    {
      title: "Changing a value",
      python: {
        teach: [
          "`=` does not mean \"is equal to\". It means \"work out the right side, then store it under the name on the left\". That is why `total = total + 5` makes sense: take the old total, add 5, store the result.",
          "The old value is gone after that. If you still need it, save it in another variable first.",
        ],
        example: r`total = 10
before = total
total = total + 5
print(before, total)
`,
        quiz: { code: "a = 3\nb = a\na = 8\nprint(b)", options: ["8", "3", "11"], answer: 1, why: "b got the value a had at that moment. Changing a later does not change b." },
      },
      cpp: {
        teach: [
          "`=` does not mean \"is equal to\". It means \"work out the right side, then store it under the name on the left\". That is why `total = total + 5;` makes sense: take the old total, add 5, store the result.",
          "Write the type only when you create the variable, not when you change it. The old value is gone after a change. If you still need it, save it in another variable first.",
        ],
        example: cppMain(r`int total = 10;
int before = total;
total = total + 5;
std::cout << before << " " << total << std::endl;`),
        quiz: { code: "int a = 3;\nint b = a;\na = 8;\nstd::cout << b;", options: ["8", "3", "11"], answer: 1, why: "b got the value a had at that moment. Changing a later does not change b." },
      },
      problems: [
        { id: "total", old: [8, 6], title: "Add to a total", prompt: "Start `total` at 10. Add 5 to it on a second line, storing the result in `total` again. Then print it.", prints: "15" },
        {
          id: "swap", title: "Swap the two boxes",
          prompt: "The labels on two boxes are the wrong way round. Between the lines that are already there, write code that swaps the **values** of `a` and `b`. Do not type the words again.",
          prints: "right left",
          starter: {
            python: 'a = "left"\nb = "right"\n\n# swap a and b here\n\nprint(a, b)\n',
            cpp: cppMain('std::string a = "left";\nstd::string b = "right";\n\n// swap a and b here\n\nstd::cout << a << " " << b << std::endl;', ["iostream", "string"]),
          },
          hint: "After a = b, what happened to the old value of a? Where could you keep it safe first?",
        },
      ],
    },
    {
      title: "Text and numbers together",
      python: {
        teach: [
          "Every value has a **type**. `21` is a whole number (`int`), `3.5` has decimals (`float`), `\"21\"` is text (`str`), and `True` or `False` is a `bool`.",
          "To put values inside a sentence, write an **f-string**: an `f` before the quotes, and the names in curly brackets.",
        ],
        example: r`name = "Bheki"
goals = 3
print(f"{name} scored {goals} goals.")
print(f"One more makes {goals + 1}!")
`,
        quiz: { code: 'x = "4"\nprint(x + x)', options: ["8", "44", "4"], answer: 1, why: "Both are text, and adding text joins it. Without the quotes it would be 8." },
      },
      cpp: {
        teach: [
          "The **type** decides what a value can do. `int` counts, `double` measures, `std::string` holds text, and `bool` is true or false.",
          "To build a sentence, print the pieces one after the other. You must write the spaces yourself, inside the quotes.",
        ],
        example: cppMain(r`std::string name = "Bheki";
int goals = 3;
std::cout << name << " scored " << goals << " goals." << std::endl;
std::cout << "One more makes " << goals + 1 << "!" << std::endl;`, ["iostream", "string"]),
        quiz: { code: 'std::string x = "4";\nstd::cout << x + x;', options: ["8", "44", "4"], answer: 1, why: "Both are text, and adding text joins it. With int it would be 8." },
      },
      problems: [
        { id: "sentence", title: "Fill in the sentence", prompt: "Store the name `Thandi` and the age `19` in two variables. Use both to print:\n\n`Thandi is 19 years old.`", prints: "Thandi is 19 years old.", hint: "Check the spaces around the number, and that no space comes before the full stop." },
        { id: "battery", title: "A phone's day", prompt: "A phone starts the day at 80 percent. It uses 15 in the morning, gains 30 while it charges, then uses 22 in the afternoon.\n\nKeep the level in **one** variable. Change it three times, and print it after each change, each on its own line.", prints: "65\n95\n73" },
      ],
    },
  ],
  challenge: {
    id: "card",
    title: "A student card",
    prompt: "The registry prints a card for each new student. Store these in variables: the name `Nomsa Dube`, the student number `20261045`, and the average `67.5`.\n\nPrint the card. The last line is the number for the next student, and your program must **work it out** from Nomsa's number.",
    prints: "Student: Nomsa Dube\nNumber: 20261045\nAverage: 67.5\nNext number: 20261046",
    hint: "The next number is a small sum with the number you already stored.",
  },
  bonus: [
    {
      id: "rotate", title: "Three chairs",
      prompt: "Three people move one chair along: the value of `c` goes to `a`, the old value of `a` goes to `b`, and the old value of `b` goes to `c`. Write the moves without typing any of the numbers again.",
      prints: "3 1 2",
      starter: {
        python: "a = 1\nb = 2\nc = 3\n\n# move the values here\n\nprint(a, b, c)\n",
        cpp: cppMain('int a = 1;\nint b = 2;\nint c = 3;\n\n// move the values here\n\nstd::cout << a << " " << b << " " << c << std::endl;'),
      },
      hint: "Someone has to stand up first. Which value will be lost if you do not save it?",
    },
    { id: "family", title: "The growing pattern", prompt: "Start with `a = 1` and `b = 1`. The next number is always the sum of the last two. Work out and print the next five numbers, each on its own line.\n\nAt every step your program may only use `a`, `b` and one more variable.", prints: "2\n3\n5\n8\n13", hint: "After you print the sum, b becomes the older number and the sum becomes the newer one. Then do the same three lines again." },
  ],
};
