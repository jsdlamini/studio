import { cppMain, r, type Topic } from "./topic";

const MAPS = ["iostream", "map", "string"];

export const dictionaries: Topic = {
  order: 9,
  ids: ["py-dicts", "cpp-maps"],
  titles: ["Dictionaries", "Maps"],
  hints: ["Use the key in square brackets to get its value.", "Include <map>, then use the key in square brackets."],
  parts: [
    {
      title: "Looking things up",
      python: {
        teach: [
          "In a list you find things by position. In a **dictionary** you find them by a **key**, like a name in a phone book: `prices = {\"maize\": 12, \"beans\": 15}`.",
          "`prices[\"maize\"]` gives 12, and `prices[\"rice\"] = 20` adds a new pair or changes an old one.",
          "Asking for a key that is not there stops the program. Check first with `if \"salt\" in prices`.",
        ],
        example: r`phone = {"Bheki": 7612, "Lindiwe": 7834}
phone["Musa"] = 7901
print(phone["Lindiwe"])
if "Zodwa" in phone:
    print("Found")
else:
    print("No number for Zodwa")
`,
        quiz: { code: 'd = {"a": 1}\nd["a"] = 5\nd["b"] = 2\nprint(len(d))', options: ["3", "2", "5"], answer: 1, why: '"a" was changed, not added again. A key can be there only once.' },
      },
      cpp: {
        teach: [
          "In an array you find things by position. In a `std::map` you find them by a **key**, like a name in a phone book. `std::map<std::string, int> prices;` has text keys and whole-number values.",
          "`prices[\"rice\"] = 20;` adds a new pair or changes an old one, and `prices[\"rice\"]` gives 20.",
          "Careful: asking for `prices[\"salt\"]` when it is not there quietly **adds** it with the value 0. Check first with `if (prices.count(\"salt\"))`.",
        ],
        example: cppMain(r`std::map<std::string, int> phone;
phone["Bheki"] = 7612;
phone["Lindiwe"] = 7834;
std::cout << phone["Lindiwe"] << std::endl;
if (phone.count("Zodwa")) {
    std::cout << "Found" << std::endl;
} else {
    std::cout << "No number for Zodwa" << std::endl;
}`, MAPS),
        quiz: { code: 'std::map<std::string, int> d;\nd["a"] = 1;\nd["a"] = 5;\nd["b"] = 2;\nstd::cout << d.size();', options: ["3", "2", "5"], answer: 1, why: '"a" was changed, not added again. A key can be there only once.' },
      },
      problems: [
        { id: "maize-price", old: [1, 1], title: "The price of maize", prompt: "Make a dictionary or map where the key `maize` has the value 12. Look the price up with its key and print it.", prints: "12" },
        { id: "price-check", title: "Price check", prompt: "The first line says how many items the shop has. Each of the next lines has an item and its price. The last line is the item a customer asks for.\n\nPrint its price, or `Not sold` if the shop does not have it.", tests: [["3\nmaize 12\nbeans 15\nrice 20\nbeans\n", "15"], ["2\nsalt 8\nsugar 25\ntea\n", "Not sold"], ["1\nsoap 11\nsoap\n", "11"]] },
      ],
    },
    {
      title: "Going through all pairs",
      python: {
        teach: [
          "`for name, votes in poll.items():` gives you each key together with its value. `poll.values()` gives only the values, so `sum(poll.values())` is the total.",
          "Python keeps the pairs in the order you added them. For alphabetical order, use `for name in sorted(poll):`.",
        ],
        example: r`stock = {"rice": 4, "beans": 9, "maize": 7}
for item, bags in stock.items():
    if bags < 5:
        print("Order more", item)
for item in sorted(stock):
    print(item, stock[item])
`,
        quiz: { code: 'd = {"x": 3, "y": 4}\nt = 0\nfor k, v in d.items():\n    t += v\nprint(t)', options: ["2", "7", "xy"], answer: 1, why: "v is the value of each pair, so it adds 3 and 4." },
      },
      cpp: {
        teach: [
          "`for (auto& p : poll)` gives you each pair. `p.first` is the key and `p.second` is the value. `auto` lets C++ work out the long type name for you.",
          "A `std::map` always goes through its keys in alphabetical order, whatever order you added them in.",
        ],
        example: cppMain(r`std::map<std::string, int> stock;
stock["rice"] = 4;
stock["beans"] = 9;
stock["maize"] = 7;
for (auto& p : stock) {
    std::cout << p.first << " " << p.second << std::endl;
}`, MAPS),
        quiz: { code: 'std::map<std::string, int> d;\nd["x"] = 3;\nd["y"] = 4;\nint t = 0;\nfor (auto& p : d) t += p.second;\nstd::cout << t;', options: ["2", "7", "xy"], answer: 1, why: "p.second is the value of each pair, so it adds 3 and 4." },
      },
      problems: [
        { id: "students", old: [11, 11], title: "The whole school", prompt: "Grade1 has 30 students, Grade2 has 28 and Grade3 has 32. Store them in a dictionary or map, and use a loop or a sum to print the total.", prints: "90" },
        { id: "winner", title: "Who won?", prompt: "The first line says how many candidates there are. Each of the next lines has a name and a number of votes. Print the name of the winner. There is never a tie.", tests: [["3\nZodwa 95\nMusa 120\nBheki 60\n", "Musa"], ["1\nLindiwe 4\n", "Lindiwe"], ["3\nAnna 10\nBen 20\nCebile 30\n", "Cebile"]], hint: "Remember two things as you go: the most votes so far, and whose they are." },
      ],
    },
    {
      title: "Counting with keys",
      python: {
        teach: [
          "A dictionary is the best tool for counting many things at once. The thing is the key, and its count is the value.",
          "The first time you meet a key it has no count yet. `counts.get(word, 0)` gives its count, or 0 when it is new. So one line does it all: `counts[word] = counts.get(word, 0) + 1`.",
        ],
        example: r`counts = {}
for animal in ["goat", "cow", "goat", "hen", "goat"]:
    counts[animal] = counts.get(animal, 0) + 1
print(counts["goat"])
print(counts.get("dog", 0))
`,
        quiz: { code: 'c = {}\nfor x in "banana":\n    c[x] = c.get(x, 0) + 1\nprint(c["a"])', options: ["1", "3", "6"], answer: 1, why: "The loop goes letter by letter, and there are three a's." },
      },
      cpp: {
        teach: [
          "A map is the best tool for counting many things at once. The thing is the key, and its count is the value.",
          "The first time you meet a key, the map gives it the value 0. That is just what a count needs, so one short line does it all: `counts[word]++;`.",
        ],
        example: cppMain(r`std::map<std::string, int> counts;
std::string animal;
for (int i = 0; i < 5; i++) {
    std::cin >> animal;
    counts[animal]++;
}
std::cout << counts["goat"] << std::endl;`, MAPS),
        stdin: "goat cow goat hen goat\n",
        quiz: { code: 'std::map<char, int> c;\nfor (char x : std::string("banana")) c[x]++;\nstd::cout << c[\'a\'];', options: ["1", "3", "6"], answer: 1, why: "The loop goes letter by letter, and there are three a's." },
      },
      problems: [
        { id: "words", title: "Count the words", prompt: "Read one number n, then n words, one per line. For each **different** word, print the word and how often it came, in alphabetical order.", tests: [["6\nrain\nsun\nrain\nwind\nsun\nrain\n", "rain 3\nsun 2\nwind 1"], ["1\nhello\n", "hello 1"], ["3\nb\na\nb\n", "a 1\nb 2"]] },
        { id: "stock", title: "The storeroom book", prompt: "The first line says how many entries the book has. Each entry is `in` or `out`, an item, and a number, like `in maize 10`. `in` adds to that item's stock and `out` takes away.\n\nPrint every item and what is left of it, in alphabetical order, even when nothing is left.", tests: [["4\nin maize 10\nin beans 5\nout maize 3\nin maize 2\n", "beans 5\nmaize 9"], ["2\nin rice 4\nout rice 4\n", "rice 0"], ["3\nin b 1\nin a 1\nin c 1\n", "a 1\nb 1\nc 1"]] },
      ],
    },
  ],
  challenge: {
    id: "basket",
    title: "The shopping basket",
    prompt: "First read how many items the shop sells, then a line for each with its name and price. After that, read how many lines the basket has, then a line for each with an item and how many the customer wants.\n\nIf an item is not sold, print `No price for` and its name straight away, and leave it out. At the end print the total, like `Total: 96`.",
    tests: [["3\nmaize 12\nbeans 15\nrice 20\n3\nmaize 3\ntea 2\nrice 3\n", "No price for tea\nTotal: 96"], ["1\nsoap 11\n1\nsoap 2\n", "Total: 22"], ["1\nsoap 11\n2\nsalt 1\nmilk 4\n", "No price for salt\nNo price for milk\nTotal: 0"]],
    hint: "Two loops, one after the other: the first fills the price list, the second uses it.",
  },
  bonus: [
    { id: "lonely", title: "The first lonely letter", prompt: "Read a word in small letters. Print the **first** letter that appears only once in it. If there is none, print `None`.", tests: [["swiss\n", "w"], ["level\n", "v"], ["aabb\n", "None"], ["x\n", "x"]], hint: "Count all the letters first. Then go through the word again, from the start." },
    { id: "top-class", title: "Best in each class", prompt: "The first line says how many results there are. Each result is a class, a name and a mark. For each class, in alphabetical order, print the class, the name of its best student, and the mark. There are no ties.", tests: [["5\n5B Musa 71\n5A Zodwa 64\n5B Anna 88\n5A Ben 59\n5C Thabo 40\n", "5A Zodwa 64\n5B Anna 88\n5C Thabo 40"], ["1\n4A Sam 10\n", "4A Sam 10"], ["3\nX A 1\nX B 3\nX C 2\n", "X B 3"]], hint: "Use the class as the key. For each class you need to remember both a mark and a name." },
  ],
};
