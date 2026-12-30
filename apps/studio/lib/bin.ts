// The bin: deleted courses and projects, kept for 30 days.
//
// Deleting moves the rows out of their tables and into wiserfiles_bin_rows, so
// no other query has to know about the bin. The rows are found by following
// the database's own foreign keys. A new table that points at a course with
// ON DELETE CASCADE is therefore kept and brought back without a change here.
import { randomUUID } from "node:crypto";
import { cp, rm } from "node:fs/promises";
import type { PoolClient } from "pg";
import { projectAssetFolder } from "@/lib/asset-folder";
import { handBack } from "@/lib/course-period-store";
import { removeCourseFiles } from "@/lib/course-teaching";
import { db, ensureMigrated, inTransaction } from "@/lib/db";

export const BIN_DAYS = 30;
export type BinKind = "course" | "project";
export type BinItem = { id: string; kind: BinKind; name: string; deletedAt: string; goneAt: string; detail: Record<string, unknown> };

type Link = { child: string; cols: string[]; parent: string; keys: string[]; onDelete: string };

/** Rows that belong to another row without a foreign key that says so. */
const LOOSE: Link[] = [
  { child: "wiserfiles_group_members", cols: ["group_id"], parent: "wiserfiles_groups", keys: ["id"], onDelete: "loose" },
];

const q = (name: string) => `"${name.replace(/"/g, '""')}"`;

async function links(tx: PoolClient): Promise<Link[]> {
  const r = await tx.query(
    `SELECT child.relname AS child, parent.relname AS parent, c.confdeltype AS on_delete,
            ARRAY(SELECT a.attname::text FROM unnest(c.conkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = k.n ORDER BY k.i) AS cols,
            ARRAY(SELECT a.attname::text FROM unnest(c.confkey) WITH ORDINALITY k(n, i) JOIN pg_attribute a ON a.attrelid = c.confrelid AND a.attnum = k.n ORDER BY k.i) AS keys
     FROM pg_constraint c JOIN pg_class child ON child.oid = c.conrelid JOIN pg_class parent ON parent.oid = c.confrelid
     WHERE c.contype = 'f' AND child.relnamespace = 'public'::regnamespace AND child.relname NOT LIKE 'wiserfiles\\_bin%'`
  );
  return r.rows.map((x) => ({ child: x.child, cols: x.cols, parent: x.parent, keys: x.keys, onDelete: x.on_delete }));
}

const kept = (table: string) => `wiserfiles_bin_rows r CROSS JOIN LATERAL jsonb_populate_record(NULL::${q(table)}, r.row) x WHERE r.bin_id = $1 AND r.table_name = '${table}'`;
const pointsAtKept = (l: Link) =>
  `(${l.cols.map((c) => `t.${q(c)}`).join(", ")}) IN (SELECT ${l.keys.map((k) => `x.${q(k)}`).join(", ")} FROM ${kept(l.parent)} AND NOT r.relink)`;

/** Copies the rows, and all that would be deleted with them, into the bin. */
async function keepRows(tx: PoolClient, binId: string, roots: { table: string; where: string; params: unknown[] }[]) {
  const all = [...(await links(tx)), ...LOOSE];
  const tables = new Set<string>();
  // Each row is locked before its children are looked for, so nothing can be
  // added under it that would then be deleted without a copy.
  const keep = async (table: string, where: string, params: unknown[]) => {
    const r = await tx.query(
      `INSERT INTO wiserfiles_bin_rows (bin_id, table_name, row)
       SELECT $1, '${table}', to_jsonb(d) FROM (SELECT t.* FROM ${q(table)} t WHERE ${where} FOR UPDATE) d
       WHERE NOT EXISTS (SELECT 1 FROM wiserfiles_bin_rows r WHERE r.bin_id = $1 AND r.table_name = '${table}' AND r.row = to_jsonb(d))`,
      [binId, ...params]
    );
    if (r.rowCount) tables.add(table);
    return Boolean(r.rowCount);
  };
  const waiting: string[] = [];
  for (const root of roots) if (await keep(root.table, root.where, root.params)) waiting.push(root.table);
  while (waiting.length) {
    const parent = waiting.shift()!;
    for (const l of all.filter((x) => x.parent === parent && (x.onDelete === "c" || x.onDelete === "loose"))) {
      if ((await keep(l.child, pointsAtKept(l), [])) && !waiting.includes(l.child)) waiting.push(l.child);
    }
  }
  // Rows that stay but lose their link, such as a student's project in a course.
  for (const l of all.filter((x) => x.onDelete === "n" && tables.has(x.parent))) {
    const names = [...new Set([...(await primaryKey(tx, l.child)), ...l.cols])];
    await tx.query(
      `INSERT INTO wiserfiles_bin_rows (bin_id, table_name, relink, row)
       SELECT $1, '${l.child}', TRUE, jsonb_build_object(${names.map((n) => `'${n}', t.${q(n)}`).join(", ")}) FROM ${q(l.child)} t
       WHERE ${pointsAtKept(l)}
         AND NOT EXISTS (SELECT 1 FROM wiserfiles_bin_rows r WHERE r.bin_id = $1 AND r.table_name = '${l.child}' AND NOT r.relink AND r.row = to_jsonb(t))`,
      [binId]
    );
  }
  for (const l of LOOSE) if (tables.has(l.parent)) await tx.query(`DELETE FROM ${q(l.child)} t WHERE ${pointsAtKept(l)}`, [binId]);
  for (const root of roots) await tx.query(`DELETE FROM ${q(root.table)} t WHERE ${root.where.replace(/\$2/g, "$1").replace(/\$3/g, "$2")}`, root.params);
}

async function primaryKey(tx: PoolClient, table: string): Promise<string[]> {
  const r = await tx.query(
    `SELECT a.attname FROM pg_index i JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = ANY(i.indkey) WHERE i.indrelid = $1::regclass AND i.indisprimary`,
    [table]
  );
  return r.rows.map((x) => x.attname as string);
}

/** Puts every row back. What it belonged to may have gone in the meantime. */
async function putRowsBack(tx: PoolClient, binId: string) {
  const all = await links(tx);
  const found = await tx.query(
    `SELECT DISTINCT r.table_name AS t, k AS col FROM wiserfiles_bin_rows r CROSS JOIN LATERAL jsonb_object_keys(r.row) k
     JOIN information_schema.columns c ON c.table_schema = 'public' AND c.table_name = r.table_name AND c.column_name = k AND c.is_generated = 'NEVER'
     WHERE r.bin_id = $1 AND NOT r.relink`,
    [binId]
  );
  const columns = new Map<string, string[]>();
  for (const f of found.rows) columns.set(f.t, [...(columns.get(f.t) ?? []), f.col]);

  const done = new Set<string>();
  const insert = async (table: string) => {
    if (done.has(table) || !columns.has(table)) return;
    done.add(table);
    const own = all.filter((l) => l.child === table);
    for (const l of [...own, ...LOOSE.filter((x) => x.child === table)]) await insert(l.parent);
    const missing = (l: Link) =>
      `(${l.cols.map((c) => `x.${q(c)} IS NOT NULL`).join(" AND ")} AND NOT EXISTS (SELECT 1 FROM ${q(l.parent)} p WHERE ${l.keys.map((k, i) => `p.${q(k)} = x.${q(l.cols[i])}`).join(" AND ")}))`;
    const names = columns.get(table)!;
    const values = names.map((n) => {
      const loose = own.filter((l) => l.onDelete === "n" && l.cols.includes(n)).map(missing);
      return loose.length ? `CASE WHEN ${loose.join(" OR ")} THEN NULL ELSE x.${q(n)} END` : `x.${q(n)}`;
    });
    const needed = own.filter((l) => l.onDelete !== "n" && l.parent !== table).map((l) => ` AND NOT ${missing(l)}`);
    await tx.query(`INSERT INTO ${q(table)} (${names.map(q).join(", ")}) SELECT ${values.join(", ")} FROM ${kept(table)} AND NOT r.relink${needed.join("")}`, [binId]);
  };
  for (const table of columns.keys()) await insert(table);

  const relinks = await tx.query(
    `SELECT DISTINCT table_name AS t, ARRAY(SELECT jsonb_object_keys(row) ORDER BY 1) AS cols FROM wiserfiles_bin_rows WHERE bin_id = $1 AND relink`,
    [binId]
  );
  for (const { t: table, cols } of relinks.rows as { t: string; cols: string[] }[]) {
    const key = await primaryKey(tx, table);
    const link = cols.filter((c) => !key.includes(c));
    if (!key.length || !link.length) continue;
    await tx.query(
      `UPDATE ${q(table)} t SET ${link.map((c) => `${q(c)} = b.${q(c)}`).join(", ")}
       FROM (SELECT x.* FROM ${kept(table)} AND r.relink AND ${link.map((c) => `r.row ? '${c}'`).join(" AND ")}) b
       WHERE ${key.map((k) => `t.${q(k)} = b.${q(k)}`).join(" AND ")} AND ${link.map((c) => `t.${q(c)} IS NULL`).join(" AND ")}`,
      [binId]
    );
  }
}

/** What goes with a course, for the question before it is deleted. */
export async function courseContents(courseId: number, on: Pick<PoolClient, "query"> | typeof db = db) {
  const r = await on.query(
    `SELECT c.code, c.title, c.period, c.owner_id,
      (SELECT COUNT(DISTINCT e.user_id)::int FROM wiserfiles_enrollments e JOIN wiserfiles_cohorts ch ON ch.id = e.cohort_id
        WHERE ch.course_id = c.id AND e.role = 'student' AND e.status = 'active') AS students,
      (SELECT COUNT(*)::int FROM wiserfiles_assessment_marks m JOIN wiserfiles_group_sessions s ON s.id = m.session_id
        JOIN wiserfiles_groups g ON g.id = s.group_id WHERE g.course_id = c.id AND (m.score IS NOT NULL OR m.absent)) AS marks,
      (SELECT COUNT(*)::int FROM wiserfiles_assignment_work w JOIN wiserfiles_problem_sets p ON p.id = w.problem_set_id WHERE p.course_id = c.id)
        + (SELECT COUNT(*)::int FROM wiserfiles_reports r JOIN wiserfiles_problem_sets p ON p.id = r.problem_set_id WHERE p.course_id = c.id) AS work
     FROM wiserfiles_courses c WHERE c.id = $1`,
    [courseId]
  );
  const c = r.rows[0];
  return c ? { code: String(c.code), title: String(c.title), period: String(c.period), ownerId: String(c.owner_id), students: Number(c.students), marks: Number(c.marks), work: Number(c.work) } : null;
}

/** False when there is no such course. */
export async function binCourse(courseId: number, userId: string): Promise<boolean> {
  await ensureMigrated();
  return inTransaction(async (tx) => {
    await tx.query(`SELECT 1 FROM wiserfiles_courses WHERE id = $1 FOR UPDATE`, [courseId]);
    const c = await courseContents(courseId, tx);
    if (!c) return false;
    const binId = randomUUID();
    await tx.query(
      `INSERT INTO wiserfiles_bin (id, kind, ref_id, name, owner_id, deleted_by, detail) VALUES ($1, 'course', $2, $3, $4, $5, $6)`,
      [binId, String(courseId), c.title, c.ownerId, userId, JSON.stringify({ code: c.code, period: c.period, students: c.students, marks: c.marks })]
    );
    await handBack(courseId, tx);
    // Cohorts only lose their link when a course goes, so they are named here.
    await keepRows(tx, binId, [
      { table: "wiserfiles_cohorts", where: "t.course_id = $2", params: [courseId] },
      { table: "wiserfiles_courses", where: "t.id = $2", params: [courseId] },
    ]);
    return true;
  });
}

/** False when the project is not in this account. */
export async function binProject(userId: string, projectId: string): Promise<boolean> {
  await ensureMigrated();
  return inTransaction(async (tx) => {
    const p = await tx.query(`SELECT name FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2 FOR UPDATE`, [userId, projectId]);
    if (!p.rows.length) return false;
    const binId = randomUUID();
    await tx.query(`INSERT INTO wiserfiles_bin (id, kind, ref_id, name, owner_id, deleted_by) VALUES ($1, 'project', $2, $3, $4, $4)`, [binId, projectId, p.rows[0].name, userId]);
    await keepRows(tx, binId, [{ table: "wiserfiles_research_projects", where: "t.user_id = $2 AND t.id = $3", params: [userId, projectId] }]);
    return true;
  });
}

const MINE = `(owner_id = $1 OR deleted_by = $1)`;
const STILL_KEPT = `deleted_at > NOW() - INTERVAL '${BIN_DAYS} days'`;

export async function listBin(userId: string, kind: BinKind): Promise<BinItem[]> {
  await ensureMigrated();
  const r = await db.query(
    `SELECT id, kind, name, detail, deleted_at, deleted_at + INTERVAL '${BIN_DAYS} days' AS gone_at FROM wiserfiles_bin WHERE ${MINE} AND kind = $2 AND ${STILL_KEPT} ORDER BY deleted_at DESC`,
    [userId, kind]
  );
  return r.rows.map((x) => ({
    id: x.id, kind: x.kind, name: x.name, detail: x.detail,
    deletedAt: new Date(x.deleted_at).toISOString(), goneAt: new Date(x.gone_at).toISOString(),
  }));
}

/** Null when it is not in this person's bin. */
export async function restoreFromBin(userId: string, binId: string): Promise<{ kind: BinKind; id: string; name: string } | null> {
  await ensureMigrated();
  return inTransaction(async (tx) => {
    const b = (await tx.query(`SELECT kind, ref_id, name, owner_id FROM wiserfiles_bin WHERE id = $2 AND ${MINE} AND ${STILL_KEPT} FOR UPDATE`, [userId, binId])).rows[0];
    if (!b) return null;
    let id = String(b.ref_id);
    let name = String(b.name);
    const change = (table: string, values: Record<string, unknown>) =>
      tx.query(`UPDATE wiserfiles_bin_rows SET row = row || $3::jsonb WHERE bin_id = $1 AND table_name = $2 AND NOT relink`, [binId, table, JSON.stringify(values)]);
    if (b.kind === "project") {
      // Still open in another window, it was saved again after it was deleted.
      const taken = await tx.query(`SELECT 1 FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2`, [b.owner_id, id]);
      if (taken.rows.length) {
        const from = projectAssetFolder(b.owner_id, id);
        id = randomUUID();
        name = `${name} (from the bin)`;
        await change("wiserfiles_research_projects", { id, name });
        await change("wiserfiles_project_versions", { project_id: id });
        const to = projectAssetFolder(b.owner_id, id);
        if (from && to) await cp(from, to, { recursive: true }).catch(() => undefined);
      }
    } else {
      // The code may have been used again since.
      const clash = await tx.query(
        `SELECT x.period FROM ${kept("wiserfiles_courses")} AND NOT r.relink AND EXISTS (SELECT 1 FROM wiserfiles_courses c WHERE c.code = x.code AND c.institution = x.institution AND c.period = x.period)`,
        [binId]
      );
      if (clash.rows.length) await change("wiserfiles_courses", { period: `${clash.rows[0].period} (from the bin, ${binId.slice(0, 4)})`.trim() });
      for (const col of ["slug", "join_code"]) {
        await tx.query(
          `UPDATE wiserfiles_bin_rows SET row = row || '{"${col}": null}'::jsonb WHERE bin_id = $1 AND table_name = 'wiserfiles_cohorts' AND NOT relink
             AND row->>'${col}' IN (SELECT ${col} FROM wiserfiles_cohorts WHERE ${col} IS NOT NULL)`,
          [binId]
        );
      }
    }
    await putRowsBack(tx, binId);
    if (b.kind === "project") {
      // Straight to the top of the list, where it will be looked for.
      await tx.query(`UPDATE wiserfiles_research_projects SET updated_at = NOW() WHERE user_id = $1 AND id = $2`, [b.owner_id, id]);
    } else {
      // The cycle before one that has not opened ends when that one begins.
      await tx.query(
        `UPDATE wiserfiles_courses old SET closes_at = c.opens_at FROM wiserfiles_courses c
         WHERE c.id = $1 AND old.id = c.previous_id AND c.opens_at > NOW() AND old.closes_at IS NOT DISTINCT FROM c.previous_closes_at`,
        [Number(id)]
      );
    }
    await tx.query(`DELETE FROM wiserfiles_bin WHERE id = $1`, [binId]);
    return { kind: b.kind as BinKind, id, name };
  });
}

/** Everything kept for a shared project, once nobody has a copy of it. */
const SHARED_TABLES = ["collab_docs", "collab_presence", "project_files", "project_invites", "shared_projects", "project_members", "project_comments", "comment_emails"];

async function removeForGood(item: { id: string; kind: BinKind; ref_id: string; owner_id: string }) {
  if (item.kind === "course") {
    await removeCourseFiles(Number(item.ref_id));
  } else {
    const again = await db.query(
      `SELECT 1 FROM wiserfiles_research_projects WHERE user_id = $1 AND id = $2
       UNION ALL SELECT 1 FROM wiserfiles_bin WHERE owner_id = $1 AND kind = 'project' AND ref_id = $2 AND id <> $3`,
      [item.owner_id, item.ref_id, item.id]
    );
    if (!again.rows.length) {
      const folder = projectAssetFolder(item.owner_id, item.ref_id);
      if (folder) await rm(folder, { recursive: true, force: true });
    }
    for (const table of SHARED_TABLES) {
      await db.query(
        `DELETE FROM wiserfiles_${table} WHERE project_id = $1
           AND NOT EXISTS (SELECT 1 FROM wiserfiles_research_projects WHERE id = $1)
           AND NOT EXISTS (SELECT 1 FROM wiserfiles_bin WHERE kind = 'project' AND ref_id = $1 AND id <> $2)`,
        [item.ref_id, item.id]
      );
    }
  }
  // Last, so that a fault above is tried again the next time.
  await db.query(`DELETE FROM wiserfiles_bin WHERE id = $1`, [item.id]);
}

/** False when it is not in this person's bin. */
export async function deleteForGood(userId: string, binId: string): Promise<boolean> {
  await ensureMigrated();
  const r = await db.query(`SELECT id, kind, ref_id, owner_id FROM wiserfiles_bin WHERE ${MINE} AND id = $2`, [userId, binId]);
  if (!r.rows.length) return false;
  await removeForGood(r.rows[0]);
  return true;
}

export async function emptyOldBin(): Promise<number> {
  await ensureMigrated();
  const r = await db.query(`SELECT id, kind, ref_id, owner_id FROM wiserfiles_bin WHERE NOT (${STILL_KEPT})`);
  for (const item of r.rows) await removeForGood(item).catch((error) => console.error("[bin]", error));
  return r.rows.length;
}

/** Looks every hour for what has been in the bin for 30 days. */
export function startBinClock(): void {
  const round = () => void emptyOldBin().catch((error) => console.error("[bin]", error));
  setTimeout(round, 60_000).unref();
  setInterval(round, 3_600_000).unref();
}
