import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { projectZip, repairPicture } from "./project-zip";

const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const bytes = Buffer.from(PNG, "base64");

describe("the ZIP of a project", () => {
  it("holds pictures as pictures and text as text", async () => {
    const { zip, leftOut } = projectZip([
      { path: "main.tex", kind: "file", content: "é \\includegraphics{a}" },
      { path: "figures/", kind: "folder", content: "" },
      { path: "figures/a.png", kind: "file", content: PNG },
      { path: "b.png", kind: "file", content: `data:image/png;base64,${PNG}` },
      { path: "c.svg", kind: "file", content: "<svg/>" },
      { path: "gone.jpg", kind: "file", content: "" },
    ]);
    const back = await JSZip.loadAsync(await zip.generateAsync({ type: "uint8array" }));
    expect(await back.file("figures/a.png")!.async("nodebuffer")).toEqual(bytes);
    expect(await back.file("b.png")!.async("nodebuffer")).toEqual(bytes);
    expect(await back.file("main.tex")!.async("string")).toBe("é \\includegraphics{a}");
    expect(await back.file("c.svg")!.async("string")).toBe("<svg/>");
    expect(leftOut).toEqual(["gone.jpg"]);
    expect(back.file("gone.jpg")).toBeNull();
  });

  it("repairs pictures from ZIPs that were downloaded before", () => {
    const text = new TextEncoder().encode(PNG).buffer as ArrayBuffer;
    expect(Buffer.from(repairPicture(text))).toEqual(bytes);
    const good = new Uint8Array(bytes).buffer as ArrayBuffer;
    expect(repairPicture(good)).toBe(good);
    const words = new TextEncoder().encode("justsomewordshere").buffer as ArrayBuffer;
    expect(repairPicture(words)).toBe(words);
  });
});
