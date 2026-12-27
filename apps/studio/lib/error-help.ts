// Turns a compiler or interpreter error into something a beginner can act on:
// the real message with server paths removed, the line number, and one plain
// sentence about what to check. Never a fix, so the student still does the work.

export type ErrorHelp = { message: string; line: number | null; tip: string };

type Rule = [RegExp, string | ((m: RegExpExecArray) => string)];

const PYTHON: Rule[] = [
  [/'(.)' was never closed/, (m) => `A ${m[1]} was opened but never closed. Look for its missing partner.`],
  [/unterminated string literal/, "A piece of text is missing its closing quote."],
  [/expected ':'/, "Lines that start with if, else, for, while, def or class must end with a colon (:)."],
  [/expected an indented block/, "The line after a colon must be indented by 4 spaces."],
  [/unexpected indent/, "This line has extra spaces in front of it."],
  [/unindent does not match|inconsistent use of tabs/, "The spaces at the start of your lines don't line up. Use 4 spaces for each level."],
  [/Maybe you meant '==' or ':='/, "Use == to compare. A single = stores a value."],
  [/Missing parentheses in call to 'print'/, "print needs brackets: print(...)."],
  [/SyntaxError/, "Python couldn't read this line. Check for a missing quote, bracket, comma or colon here or on the line above."],
  [/NameError: name '(\w+)' is not defined/, (m) => `Python doesn't know the name ${m[1]}. Check its spelling and capital letters, that it is created before this line, and that text is in quotes.`],
  [/can only concatenate str|unsupported operand type.*'(?:str|int)'/, "You are mixing text and numbers. Convert one of them with int(...) or str(...)."],
  [/TypeError: '\w+' object is not callable/, "You are using brackets ( ) on something that isn't a function. Did you give a variable the same name as a function?"],
  [/TypeError: (\w+\(\)) missing/, (m) => `${m[1]} needs more values between its brackets.`],
  [/ValueError: invalid literal for int\(\)/, "int(...) was given text that isn't a whole number."],
  [/IndexError/, "You asked for a position that doesn't exist. Counting starts at 0, so the last item is at length minus 1."],
  [/KeyError/, "That key isn't in the dictionary. Check the spelling, or test for it with in first."],
  [/ZeroDivisionError/, "Something is being divided by zero."],
  [/AttributeError: '(\w+)' object has no attribute '(\w+)'/, (m) => `A value of type ${m[1]} has nothing called ${m[2]}. Check the spelling and the type.`],
  [/ModuleNotFoundError/, "That module isn't installed here. Check the spelling."],
  [/FileNotFoundError/, "That file doesn't exist yet. Check its name, or create it first."],
  [/RecursionError/, "The function keeps calling itself and never stops. Check the case that should end it."],
  [/EOFError|asked for input/, "Your program asked for more input than it was given. Check how many times it calls input()."],
];

const CPP: Rule[] = [
  [/expected ['‘];['’]/, "A semicolon (;) is missing, usually at the end of this line or the one above."],
  [/['‘](cout|cin|endl|string|vector|map)['’] was not declared/, (m) => `Write std::${m[1]}, and check that you included the right header.`],
  [/['‘](\w+)['’] was not declared/, (m) => `C++ doesn't know the name ${m[1]}. Check its spelling, and that you created it before this line.`],
  [/undefined reference to [`'‘]main/, "Every C++ program needs an int main() function."],
  [/No such file or directory/, "That header can't be found. Check its spelling."],
  [/expected ['‘]}['’]/, "A closing brace } is missing."],
  [/expected ['‘]\)['’]/, "A closing bracket ) is missing."],
  [/missing terminating/, "A piece of text is missing its closing quote."],
  [/invalid conversion|cannot convert/, "The value's type doesn't match the variable's type."],
  [/no match for ['‘]operator(<<|>>)/, "Check the arrows: cout uses << and cin uses >>."],
  [/Segmentation fault|exited with code (?:139|-11)/, "The program touched memory it doesn't own. Check your array positions."],
];

export function explainError(raw: string, language: "python" | "cpp"): ErrorHelp {
  const message = raw
    .replace(/(?:\/[\w.-]+)*\/sandbox-[\w-]+\//g, "")
    .replace(/^Traceback \(most recent call last\):\n/, "")
    .trim();
  const lines =
    language === "python"
      ? [...message.matchAll(/line (\d+)/g)].at(-1)
      : /\.(?:cpp|cc|cxx|c|h):(\d+):\d+: (?:fatal )?error/.exec(message);
  if (/timed out/i.test(message)) {
    return { message, line: null, tip: "The program ran for too long. Look for a loop that never ends." };
  }
  for (const [pattern, tip] of language === "python" ? PYTHON : CPP) {
    const match = pattern.exec(message);
    if (match) return { message, line: lines ? Number(lines[1]) : null, tip: typeof tip === "string" ? tip : tip(match) };
  }
  return { message, line: lines ? Number(lines[1]) : null, tip: "" };
}
