import { cppMain, r, type Topic } from "./topic";

const TEXT = ["iostream", "string"];

export const classes: Topic = {
  order: 11,
  ids: ["py-classes", "cpp-classes"],
  titles: ["Classes", "Classes"],
  hints: [
    "Every method takes self first. Store values on self inside __init__.",
    "Members are private unless you write public: first. End the class with };",
  ],
  parts: [
    {
      title: "A plan for things",
      python: {
        teach: [
          "A **class** is a plan for things of one kind. An **object** is one thing made from the plan. One class `Goat` can give you a hundred goats, each with its own name and weight.",
          "`__init__` runs when an object is made. `self` means \"this object\", so `self.name = name` stores the name on it. You read it back with a dot: `g.name`.",
        ],
        example: r`class Book:
    def __init__(self, title, pages):
        self.title = title
        self.pages = pages

a = Book("Maths", 210)
b = Book("Biology", 340)
print(a.title, b.pages)
`,
        quiz: { code: "class P:\n    def __init__(self, x):\n        self.x = x\n\na = P(1)\nb = P(2)\na.x = 9\nprint(b.x)", options: ["9", "2", "1"], answer: 1, why: "Each object has its own x. Changing a does not touch b." },
      },
      cpp: {
        teach: [
          "A **class** is a plan for things of one kind. An **object** is one thing made from the plan. One class `Goat` can give you a hundred goats, each with its own name and weight.",
          "The function with the same name as the class is the **constructor**. It runs when an object is made. The part after the colon stores the values: `Goat(std::string n, int w) : name(n), weight(w) {}`.",
          "Write `public:` first, or the rest of the program cannot use what is inside. The class ends with `};`.",
        ],
        example: cppMain(r`Book a("Maths", 210);
Book b("Biology", 340);
std::cout << a.title << " " << b.pages << std::endl;`, TEXT, r`class Book {
public:
    std::string title;
    int pages;
    Book(std::string t, int p) : title(t), pages(p) {}
};`),
        quiz: { code: "struct P { int x; };\nP a{1};\nP b{2};\na.x = 9;\nstd::cout << b.x;", options: ["9", "2", "1"], answer: 1, why: "Each object has its own x. Changing a does not touch b. (A struct is a class where everything is public.)" },
      },
      problems: [
        { id: "point", old: [0, 0], title: "Your first class", prompt: "Write a class `Point` that stores one number, `x`. Make a point `p` with the value 7 and print `p.x`.", prints: "7" },
        {
          id: "goat", title: "The goat register", prompt: "Write the class `Goat`. It stores a name and a weight. The rest of the program is ready and uses your class.",
          tests: [["Mpunzi 35\n", "Mpunzi weighs 35 kg"], ["Snowy 28\n", "Snowy weighs 28 kg"]],
          starter: {
            python: 'class Goat:\n    # store the name and the weight here\n    pass\n\nname, weight = input().split()\ng = Goat(name, int(weight))\nprint(f"{g.name} weighs {g.weight} kg")\n',
            cpp: cppMain('std::string name;\nint weight;\nstd::cin >> name >> weight;\nGoat g(name, weight);\nstd::cout << g.name << " weighs " << g.weight << " kg" << std::endl;', TEXT, "class Goat {\npublic:\n    // store the name and the weight here\n};"),
          },
        },
      ],
    },
    {
      title: "Things that can do something",
      python: {
        teach: [
          "A function inside a class is a **method**. It works with the object's own values through `self`, and you call it with a dot: `acc.deposit(50)`.",
          "A good class protects its own rules. If an account may never go below zero, the `withdraw` method should check that. Then no other part of the program can forget.",
        ],
        example: r`class Tank:
    def __init__(self, litres):
        self.litres = litres

    def use(self, amount):
        if amount > self.litres:
            return False
        self.litres -= amount
        return True

t = Tank(100)
print(t.use(70), t.litres)
print(t.use(70), t.litres)
`,
        quiz: { code: "class C:\n    def __init__(self):\n        self.n = 0\n    def add(self):\n        self.n += 1\n\nc = C()\nc.add()\nc.add()\nprint(c.n)", options: ["1", "2", "0"], answer: 1, why: "The object remembers n between the two calls." },
      },
      cpp: {
        teach: [
          "A function inside a class is a **method**. It works with the object's own values, and you call it with a dot: `acc.deposit(50);`. Use the type `void` when it gives nothing back.",
          "A good class protects its own rules. If an account may never go below zero, the `withdraw` method should check that. Values under `private:` can be changed only by the class itself, so no other part of the program can break the rule.",
        ],
        example: cppMain(r`Tank t(100);
std::cout << t.use(70) << " " << t.level() << std::endl;
std::cout << t.use(70) << " " << t.level() << std::endl;`, ["iostream"], r`class Tank {
private:
    int litres;
public:
    Tank(int l) : litres(l) {}
    bool use(int amount) {
        if (amount > litres) return false;
        litres -= amount;
        return true;
    }
    int level() { return litres; }
};`),
        quiz: { code: "struct C { int n = 0; void add() { n++; } };\nC c;\nc.add();\nc.add();\nstd::cout << c.n;", options: ["1", "2", "0"], answer: 1, why: "The object remembers n between the two calls." },
      },
      problems: [
        { id: "rectangle", old: [11, 11], title: "A field that knows its size", prompt: "Write a class `Rect` with a width, a height and a method `area`. Read the width and height, on one line, make a `Rect`, and print what its method gives back.", tests: [["6 7\n", "42"], ["1 1\n", "1"], ["12 5\n", "60"]] },
        { id: "account", title: "The bank account", prompt: "Write a class `Account` with the methods `deposit` and `withdraw`. An account starts at 0 and may never go below 0.\n\nThe first line says how many actions follow. Each is `deposit` or `withdraw` and an amount. If there is not enough money for a withdrawal, print `Refused` and change nothing. At the end, print the balance.", tests: [["4\ndeposit 100\nwithdraw 30\nwithdraw 90\ndeposit 5\n", "Refused\n75"], ["1\nwithdraw 1\n", "Refused\n0"], ["2\ndeposit 50\nwithdraw 50\n", "0"]] },
      ],
    },
    {
      title: "Many objects together",
      python: {
        teach: [
          "Objects can go in a list, like any other value. A loop then asks each one the same question.",
          "Compare this with keeping names in one list and marks in another. When you sort or remove something, two lists easily get mixed up. An object keeps what belongs together in one place.",
        ],
        example: r`class Cow:
    def __init__(self, name, litres):
        self.name = name
        self.litres = litres

herd = [Cow("Nala", 12), Cow("Bella", 17)]
total = 0
for cow in herd:
    total += cow.litres
print(total)
print(herd[1].name)
`,
        quiz: { code: "class B:\n    def __init__(self, n):\n        self.n = n\n\nitems = [B(4), B(6), B(1)]\nprint(max(b.n for b in items))", options: ["4", "6", "3"], answer: 1, why: "It looks at the n of every object, and 6 is the largest." },
      },
      cpp: {
        teach: [
          "Objects can go in a vector, like any other value: `std::vector<Cow> herd;`. A loop then asks each one the same question.",
          "Write `for (Cow& c : herd)` with the `&` when you want to **change** the objects. Without it you change only a copy, and nothing seems to happen.",
        ],
        example: cppMain(r`std::vector<Cow> herd;
herd.push_back(Cow("Nala", 12));
herd.push_back(Cow("Bella", 17));
int total = 0;
for (Cow& c : herd) total += c.litres;
std::cout << total << std::endl;
std::cout << herd[1].name << std::endl;`, ["iostream", "string", "vector"], r`class Cow {
public:
    std::string name;
    int litres;
    Cow(std::string n, int l) : name(n), litres(l) {}
};`),
        quiz: { code: "struct B { int n; };\nstd::vector<B> v = {{4}, {6}, {1}};\nfor (B b : v) b.n = 0;\nstd::cout << v[1].n;", options: ["0", "6", "4"], answer: 1, why: "Without the &, the loop changes copies. The ones in the vector stay as they were." },
      },
      problems: [
        { id: "best-cow", title: "The best milk cow", prompt: "Write a class `Cow` with a name and three days of milk, and a method that gives back the total. The first line says how many cows there are. Each of the next lines has a name and three numbers.\n\nPrint the name and total of the cow that gave the most milk. There are no ties.", tests: [["3\nNala 12 10 11\nBella 9 14 13\nDaisy 12 12 8\n", "Bella 36"], ["1\nRosie 0 0 5\n", "Rosie 5"], ["2\nA 1 1 1\nB 0 0 2\n", "A 3"]] },
        { id: "clock", title: "A clock that turns over", prompt: "Write a class `Clock` with hours and minutes, and a method that moves it forward by a number of minutes. It is a 24-hour clock, so after 23:59 comes 0:00.\n\nThe first line has the starting hour and minute. The second line says how many moves follow, and then comes one number per line. After each move print the time as hours, a space, and minutes.", tests: [["23 50\n2\n15\n60\n", "0 5\n1 5"], ["8 0\n1\n30\n", "8 30"], ["12 30\n2\n1440\n29\n", "12 30\n12 59"]] },
      ],
    },
  ],
  challenge: {
    id: "library",
    title: "The school library",
    prompt: "Write a class `Book` with a title and a number of copies, and methods to lend one and to take one back.\n\nThe first line says how many titles there are. Each of the next lines has a title (one word) and its copies. Then comes the number of actions, and each action is `lend` or `return` and a title.\n\nFor each action print one line: `Maths lent`, `Maths not available` when no copy is left, or `Maths returned`. At the end print every title and its copies, in the order they were given.",
    tests: [["2\nMaths 1\nBiology 2\n4\nlend Maths\nlend Maths\nreturn Maths\nlend Biology\n", "Maths lent\nMaths not available\nMaths returned\nBiology lent\nMaths 1\nBiology 1"], ["1\nArt 0\n1\nlend Art\n", "Art not available\nArt 0"], ["1\nArt 3\n0\n", "Art 3"]],
    hint: "Find the right book by its title first. Then let the book itself decide whether it can be lent.",
  },
  bonus: [
    { id: "fraction", title: "Real fractions", prompt: "Computers are bad at thirds, but you can teach them. Write a class `Fraction` with a top and a bottom, and a method that adds another fraction and gives back a new one in its simplest form.\n\nRead four numbers on one line: the top and bottom of the first fraction, then of the second. Print the sum like `5/6`.", tests: [["1 2 1 3\n", "5/6"], ["1 4 1 4\n", "1/2"], ["2 3 1 3\n", "1/1"], ["3 10 1 6\n", "7/15"]], hint: "To simplify, divide both by the biggest number that fits into both. You met it when you covered a floor with tiles." },
    { id: "queue", title: "The clinic queue", prompt: "Write a class `Queue` for people waiting at a clinic. Whoever came first is served first, but a person who is `urgent` goes to the **front**.\n\nThe first line says how many actions follow: `join` and a name, `urgent` and a name, or `serve`. For each `serve`, print the name of the person whose turn it is, or `Empty`. At the end print how many still wait, like `Waiting: 2`.", tests: [["6\njoin Musa\njoin Anna\nurgent Ben\nserve\nserve\njoin Tom\n", "Ben\nMusa\nWaiting: 2"], ["2\nserve\njoin Zodwa\n", "Empty\nWaiting: 1"], ["3\nurgent A\nurgent B\nserve\n", "B\nWaiting: 1"]], hint: "The line for serve has only one word, so look at the action before you look for a name." },
  ],
};
