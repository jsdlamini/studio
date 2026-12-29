import { cppMain, r, type Topic } from "./topic";

export const hello: Topic = {
  order: 1,
  ids: ["py-hello", "cpp-hello"],
  titles: ["Hello, World", "Hello, World"],
  hints: [
    "Text goes inside quotes. Check capitals, spaces and punctuation: the output must match exactly.",
    "Text goes in double quotes after std::cout <<. End each statement with a semicolon.",
  ],
  parts: [
    {
      title: "Making a program speak",
      python: {
        teach: [
          "A program is a list of instructions. The computer follows them from top to bottom, one at a time, and does exactly what they say.",
          "`print()` is the instruction that shows something on the screen. Text goes between quotes, and is called a **string**. The quotes tell Python where the text starts and ends, so they are not shown.",
          "What if the text itself has double quotes in it? Put single quotes around the whole text: `print('She said \"yes\"')`.",
        ],
        example: r`print("Hello, world!")
print("Farmers", "plant", "maize")
print('The sign says "Open"')
`,
        quiz: { code: r`print("2 + 2")`, options: ["4", "2 + 2", '"2 + 2"'], answer: 1, why: "It is between quotes, so it is text. Python shows it and does no maths." },
      },
      cpp: {
        teach: [
          "A program is a list of instructions. The computer starts at `main` and follows them from top to bottom, one at a time.",
          "`std::cout <<` shows something on the screen. Text goes between double quotes, and is called a **string**. The first line, `#include <iostream>`, is what makes `std::cout` available. Every instruction ends with a semicolon.",
          "What if the text itself has double quotes in it? Put a backslash before each of them: `\"She said \\\"yes\\\"\"`.",
        ],
        example: cppMain(r`std::cout << "Hello, world!" << std::endl;
std::cout << "Farmers " << "plant maize" << std::endl;
std::cout << "The sign says \"Open\"" << std::endl;`),
        quiz: { code: r`std::cout << "2 + 2";`, options: ["4", "2 + 2", '"2 + 2"'], answer: 1, why: "It is between quotes, so it is text. C++ shows it and does no maths." },
      },
      problems: [
        { id: "maize", old: [5, 5], title: "Planting season", prompt: "Print this sentence, with the full stop:\n\n`Farmers plant maize in October.`", prints: "Farmers plant maize in October." },
        { id: "quotes", title: "Quotes inside quotes", prompt: "A story starts with someone speaking, so the double quotes must show on the screen. Print:\n\n`Gogo said \"Welcome home!\"`", prints: 'Gogo said "Welcome home!"', hint: "The computer thinks the text ends at the second double quote. The lesson shows how to keep quotes inside text." },
      ],
    },
    {
      title: "Several lines",
      python: {
        teach: [
          "Each `print()` ends its line, so the next one starts on a new line. That means the **order** of your instructions is the order of the lines on the screen.",
          "An empty `print()` shows an empty line. It is useful for leaving space in a notice or a report.",
        ],
        example: r`print("Reminder")
print()
print("Take medicine after meals.")
`,
        quiz: { code: 'print("a")\nprint()\nprint("b")', options: ["2 lines", "3 lines", "1 line"], answer: 1, why: "The empty print() is a line too, even though nothing is on it.", lines: true },
      },
      cpp: {
        teach: [
          "`std::cout` stays on the same line until you tell it to move on. `std::endl` ends the line.",
          "Two in a row, `<< std::endl << std::endl`, leave an empty line. If you forget it, the next text is stuck to the last: `onetwo`.",
        ],
        example: cppMain(r`std::cout << "Reminder" << std::endl;
std::cout << std::endl;
std::cout << "Take medicine after meals." << std::endl;`),
        quiz: { code: 'std::cout << "a" << std::endl;\nstd::cout << std::endl;\nstd::cout << "b" << std::endl;', options: ["2 lines", "3 lines", "1 line"], answer: 1, why: "The endl on its own makes a line too, even though nothing is on it.", lines: true },
      },
      problems: [
        { id: "one-two", old: [7, 7], title: "Two lines", prompt: "Print `one`, then `two` on the next line.", prints: "one\ntwo" },
        { id: "depot", old: [10, 10], title: "The depot's daily card", prompt: "A grain depot prints a small card every morning. The first line is `GRAIN DEPOT`, the second is a line of ten dashes, and the third is the word `Open`.", prints: "GRAIN DEPOT\n----------\nOpen", hint: "One instruction for each line. Count the dashes." },
      ],
    },
    {
      title: "Special characters",
      python: {
        teach: [
          "A backslash inside a string starts a **special character**. `\\n` means \"new line here\", so one `print` can show several lines.",
          "Because the backslash has this job, a normal backslash must be written twice: `\\\\` shows one `\\`. Forgetting this is a mistake even experienced programmers make.",
        ],
        example: r`print("Monday\nTuesday")
print("C:\\music")
`,
        quiz: { code: r`print("up\\down")`, options: [r`up\down`, r`up\\down`, "up and down on two lines"], answer: 0, why: "Two backslashes in the code show one on the screen." },
      },
      cpp: {
        teach: [
          "A backslash inside a string starts a **special character**. `\\n` means \"new line here\", so one string can show several lines.",
          "Because the backslash has this job, a normal backslash must be written twice: `\\\\` shows one `\\`. Forgetting this is a mistake even experienced programmers make.",
        ],
        example: cppMain(r`std::cout << "Monday\nTuesday\n";
std::cout << "C:\\music\n";`),
        quiz: { code: r`std::cout << "up\\down";`, options: [r`up\down`, r`up\\down`, "up and down on two lines"], answer: 0, why: "Two backslashes in the code show one on the screen." },
      },
      problems: [
        { id: "folder", title: "The broken folder name", prompt: "A student's program should show the folder `C:\\notes\\new`, but it prints the words on separate lines. Print the folder name correctly, on one line.", prints: r`C:\notes\new`, hint: "Look for the two places where a backslash is followed by an n. What does the computer think that means?" },
        { id: "ticket", title: "A ticket with a border", prompt: "Print a bus ticket with a border. There are ten dashes between the plus signs, and two spaces on each side of the word.", prints: "+----------+\n|  TICKET  |\n+----------+", hint: "Every line is 12 characters wide." },
      ],
    },
  ],
  challenge: {
    id: "receipt",
    title: "Sipho's receipt",
    prompt: "Sipho's shop needs a printed receipt. The paper is **16 characters** wide, and the prices must line up at the right edge.\n\nThe top and bottom of the heading are 16 equals signs. The line above the total is 16 dashes. Match every space.",
    prints: "================\n  SIPHO'S SHOP\n================\nBread      18.50\nMilk       16.00\n----------------\nTotal      34.50",
    hint: "Work on one line at a time. For a price line, count: the name, then spaces, then the price must make 16.",
  },
  bonus: [
    { id: "house", title: "Draw a house", prompt: "Pictures made of letters and signs are called ASCII art. Draw this house exactly. Watch the backslashes.", prints: "   /\\\n  /  \\\n /____\\\n |    |\n |_[]_|", hint: "Each backslash in the picture needs two in your code." },
    { id: "code-print", title: "A program about a program", prompt: "A teacher wants a worksheet that shows a line of code. Make your program print that line exactly, with its quotes and its backslashes.", prints: r`print("Say \"hi\"\n")`, hint: "Go through the line one character at a time. Which characters have a special job inside a string?" },
  ],
};
