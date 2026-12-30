import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, before, test } from "node:test";
import { BACKUP, DOWN, decide, github, look, lookCarefully } from "./watch-site.mjs";

// One small server plays both the site and GitHub.
let base;
let site = {};
let calls = [];
let issues = [];
const server = createServer(async (req, res) => {
  let text = "";
  for await (const part of req) text += part;
  if (req.url.startsWith("/repos/")) {
    calls.push([req.method, req.url.split("?")[0], text && JSON.parse(text)]);
    res.end(JSON.stringify(req.method === "GET" ? issues : { number: 7 }));
    return;
  }
  const [status, body] = (req.url === "/" ? site.home : site.health) ?? [200, "ok"];
  res.statusCode = status;
  res.end(body);
});
before(async () => {
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

const health = (database, backup) => [database ? 200 : 503, JSON.stringify({ ok: database, database, backup })];

test("a working site with a fresh backup raises nothing", async () => {
  site = { health: health(true, "ok") };
  const seen = await look(base);
  assert.deepEqual(seen, { down: null, backup: "ok" });
  assert.deepEqual(decide(seen, new Map()), []);
});

test("a broken page, a dead database and no server all count as down", async () => {
  site = { home: [502, "bad gateway"] };
  assert.match((await look(base)).down, /502/);
  site = { health: health(false, "ok") };
  assert.match((await look(base)).down, /database/);
  site = { health: [500, "<html>"] };
  assert.match((await look(base)).down, /500/);
  assert.match((await look("http://127.0.0.1:1")).down, /did not answer/);
});

test("the version before the full check raises no false alarm", async () => {
  site = { health: [404, "<html>"] };
  assert.deepEqual(decide(await look(base), new Map()), []);
});

test("a short blip is not reported", async () => {
  site = { home: [502, ""] };
  setTimeout(() => (site = { health: health(true, "ok") }), 60);
  assert.equal((await lookCarefully(base, { tries: 4, pauseMs: 60 })).down, null);
});

test("one alert per fault, closed when it is over", () => {
  const down = { down: "x", backup: null };
  assert.deepEqual(decide(down, new Map()).map((a) => [a.act, a.title]), [["open", DOWN]]);
  assert.deepEqual(decide(down, new Map([[DOWN, 1]])), []);
  // The backup is not known while the site is down, so its alert stays.
  assert.deepEqual(decide(down, new Map([[DOWN, 1], [BACKUP, 2]])), []);
  const well = { down: null, backup: "ok" };
  assert.deepEqual(decide(well, new Map([[DOWN, 1], [BACKUP, 2]])).map((a) => [a.act, a.title]), [["close", DOWN], ["close", BACKUP]]);
});

test("a missing backup is reported, a first one still running is not", () => {
  for (const backup of ["late", "none"]) assert.equal(decide({ down: null, backup }, new Map())[0].title, BACKUP);
  assert.deepEqual(decide({ down: null, backup: "starting" }, new Map()), []);
});

test("alerts opened by strangers are ignored, and closing comments first", async () => {
  issues = [
    { title: DOWN, number: 1, user: { login: "stranger" } },
    { title: BACKUP, number: 2, user: { login: "github-actions[bot]" } },
  ];
  const hub = github({ token: "t", repo: "o/r", api: base });
  assert.deepEqual([...(await hub.openAlerts())], [[BACKUP, 2]]);
  calls = [];
  await hub.open(DOWN, "why", "owner");
  await hub.close(2, "done");
  assert.deepEqual(calls, [
    ["POST", "/repos/o/r/issues", { title: DOWN, body: "why", assignees: ["owner"] }],
    ["POST", "/repos/o/r/issues/2/comments", { body: "done" }],
    ["PATCH", "/repos/o/r/issues/2", { state: "closed" }],
  ]);
});
