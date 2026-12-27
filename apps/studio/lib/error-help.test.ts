import { describe, expect, it } from "vitest";
import { explainError } from "./error-help";

describe("explainError", () => {
  it("cleans server paths and finds the line", () => {
    const help = explainError(
      `  File "/tmp/sandbox-code-Ix2foY/main.py", line 3\n    print("hi"\n         ^\nSyntaxError: '(' was never closed\n`,
      "python"
    );
    expect(help.message).not.toContain("/tmp");
    expect(help.line).toBe(3);
    expect(help.tip).toMatch(/never closed/);
  });

  it.each([
    ["NameError: name 'totl' is not defined", /totl/],
    ['TypeError: can only concatenate str (not "int") to str', /mixing text and numbers/],
    ["IndentationError: expected an indented block after 'if' statement on line 2", /4 spaces/],
    ["SyntaxError: expected ':'", /colon/],
    ["Execution timed out after 15 seconds.", /never ends/],
  ])("explains %s", (raw, tip) => expect(explainError(raw, "python").tip).toMatch(tip));

  it("explains g++ errors", () => {
    const raw = "/tmp/sandbox-code-AW/main.cpp: In function ‘int main()’:\n/tmp/sandbox-code-AW/main.cpp:4:24: error: expected ‘;’ before ‘}’ token";
    expect(explainError(raw, "cpp")).toMatchObject({ line: 4, tip: expect.stringMatching(/semicolon/i) });
    expect(explainError("main.cpp:3:5: error: ‘cout’ was not declared in this scope", "cpp").tip).toMatch(/std::cout/);
  });

  it("stays quiet when it has nothing useful to add", () => {
    expect(explainError("something unusual", "python").tip).toBe("");
  });
});
