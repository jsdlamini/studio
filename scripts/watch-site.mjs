// Asks from outside the server whether the Studio works, and tells the owner by
// opening a GitHub issue, which GitHub emails to them. The issue closes itself
// when the fault is over. Run by .github/workflows/watch-site.yml.
import { pathToFileURL } from "node:url";

export const DOWN = "Studio is down";
export const BACKUP = "The nightly Studio backup is missing";
export const TEST = "Test of the Studio alert";
const BOT = "github-actions[bot]";

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function get(url, fetcher) {
  try {
    const res = await fetcher(url, {
      headers: { "User-Agent": "studio-site-watch" },
      signal: AbortSignal.timeout(25_000),
    });
    return { status: res.status, body: await res.text() };
  } catch {
    return { status: 0, body: "" };
  }
}

/** One look at the site. `down` is a reason or null; `backup` is null when unknown. */
export async function look(site, fetcher = fetch) {
  const home = await get(`${site}/`, fetcher);
  if (home.status !== 200) {
    return { down: home.status ? `The home page gave error ${home.status}.` : "The site did not answer.", backup: null };
  }
  const health = await get(`${site}/api/health/full`, fetcher);
  // A version from before this check existed. The home page is all there is to go by.
  if (health.status === 404) return { down: null, backup: null };
  let state;
  try {
    state = JSON.parse(health.body);
  } catch {
    return { down: `The health check failed (${health.status || "no answer"}).`, backup: null };
  }
  if (state?.database !== true) return { down: "The site is up, but its database does not answer.", backup: null };
  return { down: null, backup: state.backup ?? null };
}

/** Looks again before calling it down, so a short blip or a deploy raises no alarm. */
export async function lookCarefully(site, { fetcher = fetch, tries = 4, pauseMs = 45_000 } = {}) {
  let seen;
  for (let i = 0; i < tries; i++) {
    if (i) await wait(pauseMs);
    seen = await look(site, fetcher);
    if (!seen.down) return seen;
    console.log(seen.down);
  }
  return seen;
}

/** What to open and what to close, given what was seen and which alerts are open. */
export function decide(seen, open) {
  const acts = [];
  if (seen.down && !open.has(DOWN)) acts.push({ act: "open", title: DOWN, text: seen.down });
  if (!seen.down && open.has(DOWN)) acts.push({ act: "close", title: DOWN, text: "The Studio works again." });
  const missing = seen.backup === "late" || seen.backup === "none";
  if (missing && !open.has(BACKUP)) {
    const text =
      seen.backup === "none"
        ? "The backup service is not running on the server."
        : "No good backup has been made for more than a day. The site itself works.";
    acts.push({ act: "open", title: BACKUP, text: `${text}\n\nWhat to do: "If a backup is missing" in docs/BACKUPS.md.` });
  }
  if (seen.backup === "ok" && open.has(BACKUP)) acts.push({ act: "close", title: BACKUP, text: "A new good backup was made." });
  return acts;
}

export function github({ token, repo, api = "https://api.github.com", fetcher = fetch }) {
  const call = async (method, path, body) => {
    const res = await fetcher(`${api}/repos/${repo}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "User-Agent": "studio-site-watch" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(25_000),
    });
    if (!res.ok) throw new Error(`GitHub answered ${res.status} to ${method} ${path}`);
    return res.json();
  };
  return {
    // Anyone can open an issue here, so only the watcher's own ones count.
    async openAlerts() {
      const issues = await call("GET", `/issues?state=open&creator=${encodeURIComponent(BOT)}&per_page=100`);
      return new Map(issues.filter((i) => i.user?.login === BOT && !i.pull_request).map((i) => [i.title, i.number]));
    },
    open: (title, body, owner) => call("POST", "/issues", { title, body, assignees: [owner] }),
    async close(number, body) {
      await call("POST", `/issues/${number}/comments`, { body });
      await call("PATCH", `/issues/${number}`, { state: "closed" });
    },
  };
}

async function main() {
  const { SITE_URL, GITHUB_TOKEN, GITHUB_REPOSITORY, OWNER, TEST_ALERT } = process.env;
  const hub = github({ token: GITHUB_TOKEN, repo: GITHUB_REPOSITORY });
  if (TEST_ALERT === "true") {
    const issue = await hub.open(TEST, "This is only a test. Nothing is wrong. A real alert reaches you the same way.", OWNER);
    await hub.close(issue.number, "Test finished.");
    console.log(`Test alert sent: issue ${issue.number}`);
    return;
  }
  const seen = await lookCarefully(SITE_URL);
  console.log(`Site: ${seen.down ?? "works"} Backup: ${seen.backup ?? "not known"}`);
  const open = await hub.openAlerts();
  for (const { act, title, text } of decide(seen, open)) {
    console.log(`${act}: ${title}`);
    if (act === "open") await hub.open(title, text, OWNER);
    else await hub.close(open.get(title), text);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) await main();
