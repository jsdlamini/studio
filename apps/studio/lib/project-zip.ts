// The ZIP of a project. Pictures and fonts are kept as base64 text in the
// editor, and have to go into the ZIP as the bytes they stand for.
import JSZip from "jszip";
import { isBinaryAssetPath } from "@/lib/project-assets";

type Entry = { path: string; kind: string; content: string };

const bare = (content: string) => content.replace(/^data:[^,]*,/, "").replace(/\s+/g, "");

/** left out: pictures whose bytes are not here. An empty file would only look like a picture. */
export function projectZip(entries: Entry[]): { zip: JSZip; leftOut: string[] } {
  const zip = new JSZip();
  const leftOut: string[] = [];
  for (const entry of entries) {
    if (entry.kind === "folder") continue;
    if (!isBinaryAssetPath(entry.path)) {
      const picture = /^data:image\/[^,]*;base64,/.test(entry.content);
      zip.file(entry.path, picture ? bare(entry.content) : entry.content, picture ? { base64: true } : undefined);
    } else if (entry.content) {
      zip.file(entry.path, bare(entry.content), { base64: true });
    } else {
      leftOut.push(entry.path);
    }
  }
  return { zip, leftOut };
}

const SIGNATURES = ["\x89PNG", "\xff\xd8\xff", "GIF8", "BM", "RIFF", "%PDF", "\0\x01\0\0", "\0\0\x01\0", "OTTO", "true"];

/** Earlier downloads hold pictures as base64 text. Gives back the real bytes, so those ZIPs can still be imported. */
export function repairPicture(bytes: ArrayBuffer): ArrayBuffer {
  const head = new Uint8Array(bytes, 0, Math.min(16, bytes.byteLength));
  if (!head.length || !/^[A-Za-z0-9+/=]+$/.test(String.fromCharCode(...head))) return bytes;
  const text = new TextDecoder("latin1").decode(bytes).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return bytes;
  try {
    const raw = atob(text);
    if (!SIGNATURES.some((s) => raw.startsWith(s))) return bytes;
    return Uint8Array.from(raw, (c) => c.charCodeAt(0)).buffer;
  } catch {
    return bytes;
  }
}
