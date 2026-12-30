import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const query = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ db: { query } }));

import { backupState, checkSite } from "./site-health";

const NOW = 1_800_000_000;
const hours = (n: number) => NOW - n * 3600;

describe("backupState", () => {
  it("is fine for a backup from last night and late after a missed one", () => {
    expect(backupState(hours(1), hours(500), NOW)).toBe("ok");
    expect(backupState(hours(25), hours(500), NOW)).toBe("ok");
    expect(backupState(hours(31), hours(1), NOW)).toBe("late");
  });

  it("gives a new service time for its first backup", () => {
    expect(backupState(null, hours(1), NOW)).toBe("starting");
    expect(backupState(null, hours(3), NOW)).toBe("late");
    expect(backupState(null, null, NOW)).toBe("none");
  });
});

describe("checkSite", () => {
  let dir: string;
  beforeEach(async () => {
    dir = await mkdtemp(path.join(tmpdir(), "backup-status-"));
    vi.stubEnv("BACKUP_STATUS_DIR", dir);
    query.mockReset();
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(dir, { recursive: true });
  });

  it("reads the time the backup service wrote", async () => {
    query.mockResolvedValue({ rows: [] });
    await writeFile(path.join(dir, "last-good"), `${Math.floor(Date.now() / 1000)}\n`);
    expect(await checkSite()).toEqual({ ok: true, database: true, backup: "ok" });
  });

  it("reports a database that refuses or never answers", async () => {
    query.mockRejectedValue(new Error("password for secret-host"));
    expect(await checkSite()).toEqual({ ok: false, database: false, backup: "none" });
    query.mockReturnValue(new Promise(() => undefined));
    expect((await checkSite(20)).database).toBe(false);
  });

  it("does not take a damaged status file as a good backup", async () => {
    query.mockResolvedValue({ rows: [] });
    await writeFile(path.join(dir, "last-good"), "");
    expect((await checkSite()).backup).toBe("none");
  });
});
