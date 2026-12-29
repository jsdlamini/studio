import { describe, expect, it } from "vitest";
import { applyResults, planLiveResults, readResults, RESULTS_FILE, resultNames, topLevelNames, withResultsLine, writeResultsInto } from "./live-results";

const file = (path: string, content: string) => ({ path, kind: "file" as const, content });
const paper = (body: string) => file("main.tex", `\\documentclass{article}\n\\begin{document}\n${body}\n\\end{document}\n`);
const code = file("analysis.py", "import csv\nmean = 3\nlow, high = 1, 5\ndef f():\n    hidden = 1\n");

describe("planLiveResults", () => {
  it("finds the file that sets each value", () => {
    const plan = planLiveResults([paper("\\fromcode{mean} \\fromcode[2]{high} \\tablefromcode{low} % \\fromcode{gone}"), code])!;
    expect(plan.scripts).toEqual([
      { path: "analysis.py", figures: [], values: [
        { key: "mean", variable: "mean", digits: "", table: false },
        { key: "high", variable: "high", digits: "2", table: false },
        { key: "low", variable: "low", digits: "", table: true },
      ] },
    ]);
    expect(plan.incomplete).toBe(true);
    expect(plan.problems).toEqual([]);
  });
  it("leaves ordinary papers and unused code alone", () => {
    expect(planLiveResults([paper("Hello")])).toBeNull();
    expect(planLiveResults([paper("Hello"), code])).toBeNull();
    expect(planLiveResults([paper("\\newcommand{\\fromcode}[1]{#1} \\fromcode{mean}"), code])).toBeNull();
  });
  it("explains a missing or repeated name, at its line", () => {
    const plan = planLiveResults([paper("\\fromcode{nope}\n\\fromcode{mean}"), code, file("b.py", "mean = 4\n")])!;
    expect(plan.problems.map((p) => [p.line, p.message])).toEqual([[3, "No Python file here sets nope."], [4, "mean is set in analysis.py and b.py."]]);
    expect(planLiveResults([paper("\\fromcode{b/mean}"), code, file("b.py", "mean = 4\n")])!.scripts[0].path).toBe("b.py");
  });
  it("links a figure to the code that saves or draws it", () => {
    const saves = file("plot.py", 'plt.savefig("figures/yield.png")');
    expect(planLiveResults([paper("\\includegraphics[width=1cm]{figures/yield}"), saves])!.scripts).toEqual([{ path: "plot.py", values: [], figures: [] }]);
    const draws = file("plot.py", "plt.plot([1])");
    expect(planLiveResults([paper("\\includegraphics{figures/plot-2.png}"), draws])!.scripts[0].figures).toEqual([{ path: "figures/plot-2.png", index: 1 }]);
  });
});

describe("applyResults", () => {
  const start = [paper("Mean \\fromcode{mean}, $\\fromcode[1]{mean}$."), code, file("data.csv", "1\n")];
  const run = (entries: typeof start, text: string, saved: string[] = []) =>
    applyResults(entries, "main.tex", planLiveResults(entries)!, { values: [{ key: "mean", digits: "", table: false, text }, { key: "mean", digits: "1", table: false, text: `${text}.0` }] }, saved) as typeof start;

  it("adds the results once, and is then up to date", () => {
    const after = run(start, "3");
    expect(after[0].content.match(/\\input\{results-from-code\}/g)).toHaveLength(1);
    const plan = planLiveResults(after)!;
    expect(plan.incomplete).toBe(false);
    expect(plan.recorded).toBe(plan.inputs);
    expect(run(after, "3")).toEqual(after);
  });
  it("notices changed code and data, but not a changed paper or its own output", () => {
    const after = [...run([...start, file("out.csv", "a")], "3", ["out.csv"])];
    const fresh = (entries: typeof start) => { const p = planLiveResults(entries)!; return p.recorded === p.inputs; };
    const change = (path: string) => after.map((e) => (e.path === path ? { ...e, content: `${e.content}\n` } : e));
    expect(fresh(change("main.tex"))).toBe(true);
    expect(fresh(change("out.csv"))).toBe(true);
    expect(fresh(change("analysis.py"))).toBe(false);
    expect(fresh(change("data.csv"))).toBe(false);
  });
  it("keeps earlier values, and stays out of date, when the code fails", () => {
    const after = run(start, "3").map((e) => (e.path === "analysis.py" ? { ...e, content: "mean = 1/0\n" } : e));
    const failed = applyResults(after, "main.tex", planLiveResults(after)!, { failed: [{ path: "analysis.py", error: "x" }] }, []);
    expect(readResults(failed).values.get("fromcode::mean")).toBe("3");
    const plan = planLiveResults(failed)!;
    expect(plan.recorded).not.toBe(plan.inputs);
  });
  it("writes the values into the text for exports", () => {
    expect(writeResultsInto(run(start, "3")).find((e) => e.path === "main.tex")!.content).toContain("Mean 3, $3.0$.");
  });
  it("offers names with their last value", () => {
    expect(resultNames(run(start, "3"))[0]).toEqual({ name: "mean", detail: "3  analysis.py" });
  });
});

it("reads top-level names only", () => {
  expect(topLevelNames('a = 1\nb: int = 2\n"""\nc = 3\n"""\nif a == 1:\n    d = 4\n_e = 5\nx.y = 6')).toEqual(["a", "b"]);
});
it("puts the results line before the text, and only once", () => {
  const tex = "\\documentclass{a}\n\\begin{document}\n";
  expect(withResultsLine(tex)).toBe("\\documentclass{a}\n\\input{results-from-code}\n\\begin{document}\n");
  expect(withResultsLine(withResultsLine(tex))).toBe(withResultsLine(tex));
  expect(RESULTS_FILE).toBe("results-from-code.tex");
});
