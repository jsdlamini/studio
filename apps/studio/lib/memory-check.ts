// Turns what the C++ memory checker (AddressSanitizer, UBSan) reports into the
// line to look at and a sentence a beginner can act on.
import type { Problem } from "./problems";

const FRAME = /^\s*#\d+ 0x[0-9a-f]+ in (.+) (\/[^:\n]+):(\d+)(?::\d+)?$/gm;
const JOB_DIR = /^.*?\/sandbox-[^/]+\//;

/** The first line of the student's own code in a list of calls. */
function ownFrame(calls: string): { path: string; line: number } | null {
  for (const m of calls.matchAll(FRAME)) {
    if (/^\/(?:usr|lib|build)\//.test(m[2])) continue;
    return { path: m[2].replace(JOB_DIR, ""), line: Number(m[3]) };
  }
  return null;
}

const LAST_PLACE = "The last place is one less than the size, so a loop should stop with < and not <=.";

/** Checks that let the program carry on, printed as `main.cpp:4:17: runtime error: …`. */
function explainRuntime(message: string): string | null {
  const index = /index (-?\d+) out of bounds for type '[^'[]*\[(\d+)\]/.exec(message);
  if (index) {
    const size = Number(index[2]);
    return `This uses place ${index[1]}, but the array only has places 0 to ${size - 1}. ${Number(index[1]) < 0 ? "Places never go below 0." : LAST_PLACE}`;
  }
  if (/division by zero/.test(message)) return "Something is being divided by zero. Check the number before dividing.";
  if (/integer overflow/.test(message)) return "This number got too big for its type. An int stops near 2 billion, so use long long.";
  if (/null pointer/.test(message)) return "This pointer doesn't point to anything (it is null). Give it something to point to first.";
  if (/shift exponent/.test(message)) return "This shifts by more places than the number has, or by a negative amount.";
  if (/not a valid value for type 'bool'/.test(message)) return "This bool was never given a value. Set it to true or false when you make it.";
  if (/reached the end of a value-returning function|without returning a value/.test(message)) return "This function promises to return a value, but reached its end without one.";
  return null;
}

/** Library checks, printed just before the program is stopped. */
function explainStop(output: string): { message: string; tip: string } {
  const check = [...output.matchAll(/Assertion '([^'\n]+)' failed/g)].at(-1)?.[1];
  if (check) {
    const tip = /empty/.test(check)
      ? "This list is empty, so it has no first or last item. Check empty() before using it."
      : /size\(\)|_Nm|__n/.test(check)
        ? `This asks for a place past the end of the list. ${LAST_PLACE}`
        : /get\(\) != |!= nullptr|_M_is_engaged|_M_get/.test(check)
          ? "This is used before it holds anything. Give it a value first."
          : "The library stopped the program because this breaks one of its rules.";
    return { message: /empty/.test(check) ? "list is empty" : "place out of range", tip };
  }
  const thrown = [...output.matchAll(/terminate called after throwing an instance of '([^']+)'(?:\s+what\(\):\s*(.*))?/g)].at(-1);
  if (thrown) {
    const tip = /out_of_range/.test(thrown[1])
      ? `This asks for a place that isn't there. ${LAST_PLACE}`
      : /invalid_argument/.test(thrown[1])
        ? "This text couldn't be turned into a number. Check what was typed or read."
        : /bad_alloc|length_error/.test(thrown[1])
          ? "This asks for far too much memory. Check the size, which may be negative."
          : "An error was thrown here and nothing caught it. Use try and catch to handle it.";
    return { message: `${thrown[1]}${thrown[2] ? `: ${thrown[2].trim()}` : ""}`, tip };
  }
  return { message: "The program stopped itself", tip: "The program called abort(), or an assert() was false." };
}

function explainReport(report: string, output: string): Problem | null {
  const head = /ERROR: AddressSanitizer: (.+)/.exec(report)?.[1] ?? "";
  if (!head) return null;
  const kind = head.split(/ on (?:unknown )?address|: | \(|\s0x/)[0].trim();
  const at = ownFrame(report);
  const freed = ownFrame(/freed by thread[^\n]*\n((?:\s*#.*\n?)+)/.exec(report)?.[1] ?? "");
  const variable = /'([^']+)'(?: \(line \d+\))? <== Memory access/.exec(report)?.[1] ?? /global variable '([^']+)'/.exec(report)?.[1];
  const action = /^WRITE of size/m.test(report) ? "writes" : "reads";
  let message = kind;
  let tip = "The program touched memory it doesn't own. Check your array places and pointers.";
  if (/underflow/.test(kind)) tip = `This ${action} before the start${variable ? ` of ${variable}` : ""}. Places start at 0.`;
  else if (/(?:buffer|container)-overflow/.test(kind)) tip = `This ${action} past the end of ${variable ?? "the memory you made"}. ${LAST_PLACE}`;
  else if (/use-after-free/.test(kind)) tip = `This memory was already deleted${freed ? ` on line ${freed.line}` : ""}. Don't use a pointer after deleting it.`;
  else if (/double-free/.test(kind)) tip = `This is deleted twice${freed ? `. The first time was on line ${freed.line}` : ""}. Delete each thing once.`;
  else if (/alloc-dealloc-mismatch/.test(kind)) tip = "Memory made with new[] needs delete[], and memory made with new needs delete.";
  else if (/bad-free|attempting free/.test(head)) tip = "Only delete memory that was made with new.";
  else if (/use-after-(?:return|scope)/.test(kind)) tip = "This points to a variable that no longer exists, because the block or function it was in has ended.";
  else if (/stack-overflow/.test(kind)) tip = "A function keeps calling itself without stopping. Add a case where it returns without another call.";
  else if (/allocation-size-too-big|out-of-memory|calloc-overflow/.test(head)) tip = "This asks for far too much memory. Check the size, which may be negative.";
  else if (/^FPE/.test(kind)) {
    message = "division by zero";
    tip = "Something is being divided by zero. Check the number before dividing.";
  } else if (/^SEGV/.test(kind)) {
    message = "Segmentation fault";
    if (/zero page/.test(report)) tip = "This pointer doesn't point to anything (it is null). Give it something to point to first.";
  } else if (/^ABRT/.test(kind)) ({ message, tip } = explainStop(output));
  return { path: at?.path ?? null, line: at?.line ?? null, severity: "error", message, tip };
}

/** `report` is what the checker wrote; `output` is what the terminal showed. */
export function memoryProblems(output: string, report = ""): Problem[] {
  const found: Problem[] = [];
  for (const m of output.matchAll(/^(\S[^:\n]*\.(?:cpp|cc|cxx|c|h|hpp)):(\d+):\d+: runtime error: (.*)$/gm)) {
    if (/insufficient space for an object|misaligned address/.test(m[3])) continue;
    found.push({ path: m[1].replace(JOB_DIR, "").replace(/^\.\//, ""), line: Number(m[2]), severity: "error", message: m[3].trim(), tip: explainRuntime(m[3]) ?? "" });
  }
  const stopped = explainReport(report, output);
  // The checks above often explain the same line better.
  if (stopped && !found.some((p) => p.line === stopped.line && p.path === stopped.path)) found.push(stopped);
  for (const leak of report.matchAll(/^Direct leak of (\d+) byte[^\n]*\n((?:\s*#.*\n?)+)/gm)) {
    const at = ownFrame(leak[2]);
    if (at) found.push({ ...at, severity: "warning", message: `${leak[1]} bytes never deleted`, tip: "Memory made here with new is never deleted. Add a delete, or use a vector." });
  }
  return found;
}
