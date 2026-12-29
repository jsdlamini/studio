import { describe, expect, it } from "vitest";
import { runProblems } from "./problems";
import { runCommandFor } from "./run-command";

// Real reports, shortened.
const frames = (line: number, extra = "") =>
  `${extra}    #1 0x563469a4d55c in main /tmp/sandbox-term-Ab12/main.cpp:${line}\n    #2 0x7fabaec2a1c9 in __libc_start_call_main ../sysdeps/nptl/libc_start_call_main.h:58\n`;
const asan = (head: string, line: number, rest = "") => `=====\n==1==ERROR: AddressSanitizer: ${head}\n${frames(line)}${rest}SUMMARY: AddressSanitizer: x\n`;
const first = (output: string, report: string) => runProblems(output, "cpp", report)[0];

describe("the memory checker's reports in plain words", () => {
  it("names the place that does not exist, once", () => {
    const out = "\u001b[1mmain.cpp:4:17:\u001b[1m\u001b[31m runtime error: \u001b[1m\u001b[0m\u001b[1mindex 3 out of bounds for type 'int [3]'\u001b[1m\u001b[0m\r\nmain.cpp:4:17: runtime error: load of address 0x7f with insufficient space for an object of type 'int'\r\n";
    const found = runProblems(out, "cpp", asan("stack-buffer-overflow on address 0x7f at pc 0x5", 4, "    [32, 44) 'marks' (line 2) <== Memory access at offset 44 overflows this variable\n"));
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ path: "main.cpp", line: 4, severity: "error" });
    expect(found[0].tip).toContain("uses place 3, but the array only has places 0 to 2");
  });
  it("names the array when only the address checker speaks", () => {
    expect(first("", asan("stack-buffer-overflow on address 0x7f at pc 0x5", 7, "    [32, 44) 'marks' (line 2) <== Memory access at offset 44 overflows this variable\n")).tip).toContain("reads past the end of marks");
  });
  it("says where memory was deleted", () => {
    const freed = `freed by thread T0 here:\n    #0 0x7eff7b4ff5e8 in operator delete(void*, unsigned long) ../../../../src/libsanitizer/asan/asan_new_delete.cpp:164\n${frames(3)}\n`;
    expect(first("", asan("heap-use-after-free on address 0x50 at pc 0x5", 4, freed))).toMatchObject({ line: 4, tip: expect.stringContaining("already deleted on line 3") });
    expect(first("", asan("attempting double-free on 0x50 in thread T0:", 5, freed)).tip).toContain("deleted twice. The first time was on line 3");
  });
  it("skips the library's own lines for a vector mistake", () => {
    const report = asan("ABRT on unknown address 0x00 (pc 0x7f)", 5).replace("    #1", "    #6 0x55 in std::vector<int, std::allocator<int> >::operator[](unsigned long) /usr/include/c++/12/bits/stl_vector.h:1128\n    #7");
    expect(first("stl_vector.h:1128: x: Assertion '__n < this->size()' failed.\r\n", report)).toMatchObject({ path: "main.cpp", line: 5, tip: expect.stringContaining("past the end of the list") });
    expect(first("x: Assertion '!this->empty()' failed.\r\n", report).tip).toContain("list is empty");
    expect(first("terminate called after throwing an instance of 'std::out_of_range'\r\n  what():  basic_string::at: __n (which is 7)\r\n", report)).toMatchObject({ message: "std::out_of_range: basic_string::at: __n (which is 7)", tip: expect.stringContaining("isn't there") });
  });
  it("explains null pointers, endless calls and leaks", () => {
    expect(first("", asan("SEGV on unknown address 0x000000000000 (pc 0x5)", 3, "==1==Hint: address points to the zero page.\n")).tip).toContain("null");
    expect(first("", asan("stack-overflow on address 0x7f (pc 0x7f)", 1)).tip).toContain("keeps calling itself");
    expect(first("", `==1==ERROR: LeakSanitizer: detected memory leaks\n\nDirect leak of 40 byte(s) in 1 object(s) allocated from:\n${frames(2)}\n`)).toMatchObject({ line: 2, severity: "warning", message: "40 bytes never deleted" });
  });
  it("says nothing when nothing is wrong", () => {
    expect(runProblems("Total: 210\n$ ", "cpp", "")).toEqual([]);
    expect(runProblems("Total: 210\n$ ", "cpp", "==1==LeakSanitizer has encountered a fatal error.\n")).toEqual([]);
  });
});

it("checks memory unless asked not to", () => {
  const main = { path: "main.cpp", kind: "file", content: "int main() {}" };
  expect(runCommandFor(main, [main], "cpp")).toContain("-fsanitize=address,undefined");
  expect(runCommandFor(main, [main], "cpp", false)).toBe("g++ -std=c++17 -O2 -Wall -o program main.cpp && ./program");
});
