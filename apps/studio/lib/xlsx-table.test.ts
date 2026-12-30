import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { xlsxResponse } from "./xlsx-table";

const canMake = (() => { try { execFileSync("python3", ["-c", "import openpyxl"], { stdio: "ignore" }); return true; } catch { return false; } })();

describe.skipIf(!canMake)("xlsxResponse", () => {
  // The app is started from apps/studio, which is also where these tests run.
  it("finds its script from the folder the app is started in", async () => {
    const res = await xlsxResponse({ title: "T", headers: ["A"], rows: [["1"]] }, "t.xlsx");
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).subarray(0, 2).toString()).toBe("PK");
  });
});
