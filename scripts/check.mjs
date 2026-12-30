#!/usr/bin/env node
/**
 * CHECK — step 7 of docs/PROTOCOL.md, for any benchmark, in any repo that has
 * a copy of this script + scripts/lib/lock.mjs (spec: docs/specs/BUILD-LOOP.md §3).
 *
 *   node scripts/check.mjs --benchmark "tagPost()" [--app publish] [--lock benchmarks/LOCK.json] [--tried "..."] -- <test command...>
 *
 * 1. verify every lock (LOCK / LOCK.json) — a broken lock is a failed check
 * 1b. ask notify whether Thomas approved every locked file's exact SHA-256
 *    (docs/DEV-PAGE.md). Any unapproved file, or notify unreachable: refuse,
 *    exit 4, nothing reported and no try used. It isn't the builder's fault.
 * 2. run the test command (per-test results go to notify for the Dev page;
 *    vitest gets a JSON reporter added, node --test is read from its TAP)
 * 3. report build.passed / build.check_failed to notify
 *    (NOTIFY_URL + NOTIFY_APP_KEY; unset = dry run, prints the event)
 * 4. keep a local try count in .check-attempts.json; on the 3rd failure in a
 *    row print STOP and exit 3. notify keeps its own count — that's what pings.
 *
 *   [--dry-run]    everything except reporting to notify and counting a try
 *   [--try <url>]  the Try it link for Thomas's verdict (the sandbox URL of the real output)
 *
 * Exit: 0 pass · 1 fail (try again: fix the code, never the tests) · 3 stop ·
 *       4 waiting for Thomas to approve the lock (don't build against these tests yet).
 */
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { verifyAll, parseManifest, lockedFiles, unapprovedFiles } from "./lib/lock.mjs";

const MAX_TRIES = 3;
const root = process.cwd();
const argv = process.argv.slice(2);
const dash = argv.indexOf("--");
const opts = dash === -1 ? argv : argv.slice(0, dash);
const cmd = dash === -1 ? [] : argv.slice(dash + 1);
const opt = (name) => {
  const i = opts.indexOf(name);
  return i === -1 ? undefined : opts[i + 1];
};
const benchmark = opt("--benchmark");
const app = opt("--app");
const tried = opt("--tried");
const lockOpt = opt("--lock"); // which manifest is this benchmark's (default: all of them)
const tryUrl = opt("--try");
const dryRun = opts.includes("--dry-run"); // verify lock + approvals and run the tests, but report nothing and count no try
if (!benchmark || cmd.length === 0) {
  console.error('usage: node scripts/check.mjs --benchmark "tagPost()" [--app publish] [--lock benchmarks/LOCK.json] [--tried "..."] -- <test command...>');
  process.exit(2);
}

// 1 · locks
const locks = verifyAll(root);
const lockProblems = locks.manifests.flatMap((m) => m.problems.map((p) => `${p.kind} ${p.file}`));

// What the Builds page shows for this benchmark's lock: its folders and a short hash of its manifest.
const mine = lockOpt ? locks.manifests.filter((m) => m.path === lockOpt) : locks.manifests;
const lockInfo = (() => {
  if (mine.length === 0) return { lock: "none" };
  const h = createHash("sha256");
  const dirs = [];
  for (const m of mine) {
    const text = readFileSync(join(root, m.path), "utf8");
    h.update(text);
    try {
      const parsed = parseManifest(m.path, text);
      dirs.push(...(parsed.dirs.length ? parsed.dirs : [m.path.replace(/\/?[^/]+$/, "") || "."]));
    } catch {
      dirs.push(m.path);
    }
  }
  const out = { lock: locks.ok ? "intact" : "broken", lockDirs: [...new Set(dirs)].join(", "), lockHash: h.digest("hex").slice(0, 8) };
  if (!locks.ok) out.lockProblem = lockProblems.slice(0, 3).join(", ");
  return out;
})();

// 1b · Thomas's approval of every locked file (only when the hashes hold)
const base = process.env.NOTIFY_URL;
const auth = process.env.NOTIFY_APP_KEY ? { authorization: `Bearer ${process.env.NOTIFY_APP_KEY}` } : {};
const files = lockedFiles(mine.map((m) => {
  try {
    return parseManifest(m.path, readFileSync(join(root, m.path), "utf8"));
  } catch {
    return { files: {} };
  }
}));
if (locks.ok) {
  const waitForThomas = (why) => {
    console.error(`✋ WAITING FOR THOMAS · ${benchmark}: ${why}\n   Don't build against these tests yet. Nothing was reported and no try was used.`);
    process.exit(4);
  };
  if (Object.keys(files).length === 0) waitForThomas("no locked test files for this benchmark (lock manifest missing or empty).");
  if (!base) waitForThomas("NOTIFY_URL is unset, so Thomas's approval can't be confirmed.");
  let approved;
  try {
    const shas = [...new Set(Object.values(files))].join(",");
    const res = await fetch(`${base.replace(/\/$/, "")}/api/approvals?sha=${shas}`, { headers: auth, signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`notify answered ${res.status}`);
    approved = new Set(((await res.json()).approvals ?? []).map((a) => a.sha256));
  } catch (err) {
    waitForThomas(`couldn't reach notify to confirm his approval (${err instanceof Error ? err.message : err}).`);
  }
  const missing = unapprovedFiles(files, approved);
  if (missing.length) waitForThomas(`not approved yet: ${missing.map((m) => `${m.file} (${m.sha256.slice(0, 12)}…)`).join(", ")}. He approves on notify's Dev page.`);
}

// 2 · tests (only if the lock holds — a broken lock is never a pass)
let testsOk = false;
let output = "";
const vitestJson = join(tmpdir(), `check-${process.pid}-vitest.json`);
const isVitest = cmd.some((c) => /(^|\/)vitest(\.m?js)?$/.test(c));
const runCmd = isVitest ? [...cmd, "--reporter=default", "--reporter=json", `--outputFile.json=${vitestJson}`] : cmd;
if (locks.ok) {
  const run = spawnSync(runCmd[0], runCmd.slice(1), { cwd: root, encoding: "utf8", env: process.env });
  output = `${run.stdout ?? ""}${run.stderr ?? ""}`;
  process.stdout.write(output);
  testsOk = run.status === 0;
} else {
  console.error(`✗ lock broken: ${lockProblems.join(", ")}`);
}

// per-test results for the Dev page (Mimir-style rows): vitest JSON, else TAP
const clip = (v, n = 600) => (typeof v === "string" ? v.slice(0, n) : undefined);
const cases = [];
if (isVitest && existsSync(vitestJson)) {
  try {
    const j = JSON.parse(readFileSync(vitestJson, "utf8"));
    for (const f of j.testResults ?? [])
      for (const a of f.assertionResults ?? []) {
        const msg = (a.failureMessages ?? []).join("\n");
        const exp = msg.match(/Expected:?\s*([\s\S]*?)\n\s*(?:Received|\+ Received)/)?.[1];
        const act = msg.match(/Received:?\s*([\s\S]*?)(?:\n\s*\n|\n\s+at |$)/)?.[1];
        cases.push({ name: a.title, status: a.status === "passed" ? "pass" : a.status === "failed" ? "fail" : "skip", expected: clip(exp), actual: clip(act), message: a.status === "failed" ? clip(msg.split("\n")[0], 400) : undefined });
      }
  } catch {
    /* no per-test detail; the totals below still count */
  }
  rmSync(vitestJson, { force: true });
} else {
  const re = /^(\s*)(ok|not ok) \d+ - (.+?)(?: # (SKIP|TODO).*)?$/gm;
  let m;
  while ((m = re.exec(output))) {
    if (m[1].length > 4) continue; // nested subtests of a describe: keep top two levels
    const tail = output.slice(m.index, m.index + 2000);
    const exp = tail.match(/^\s+expected:\s*(.+)$/m)?.[1];
    const act = tail.match(/^\s+actual:\s*(.+)$/m)?.[1];
    const status = m[4] ? "skip" : m[2] === "ok" ? "pass" : "fail";
    cases.push({ name: m[3], status, ...(status === "fail" ? { expected: clip(exp), actual: clip(act) } : {}) });
  }
}
const vitestTotals = isVitest ? { p: cases.filter((c) => c.status === "pass").length, f: cases.filter((c) => c.status === "fail").length } : null;
const pass = locks.ok && testsOk;

const num = (re) => {
  const m = output.match(re);
  return m ? Number(m[1]) : undefined;
};
const passed = vitestTotals && cases.length ? vitestTotals.p : num(/^# pass (\d+)/m);
const failedN = vitestTotals && cases.length ? vitestTotals.f : num(/^# fail (\d+)/m);
const total = passed !== undefined && failedN !== undefined ? passed + failedN : undefined;
const firstFail = output.match(/^not ok \d+ - (.+)$/m)?.[1] ?? cases.find((c) => c.status === "fail")?.name;
const failing = !locks.ok
  ? `lock broken: ${lockProblems.slice(0, 3).join(", ")}`
  : firstFail
    ? `${failedN ?? "some"} test(s) failing, first: ${firstFail}`
    : "test command failed";

// 3 · report to notify
const data = { benchmark, ...(app ? { app } : {}), ...lockInfo, ...(passed !== undefined ? { passed } : {}), ...(total !== undefined ? { total } : {}), files, cases: cases.slice(0, 80), ...(tryUrl ? { tryUrl } : {}) };
if (!pass) {
  data.failing = failing;
  if (tried) data.tried = tried;
}
const body = { accountId: "syntellic", event: pass ? "build.passed" : "build.check_failed", data };
if (dryRun) {
  console.log(`[check] --dry-run: ${pass ? "PASS" : "FAIL"} · ${cases.length} test result(s) read · nothing reported, no try counted`);
  process.exit(pass ? 0 : 1);
}
if (!base) {
  console.log(`[check] NOTIFY_URL unset — dry run, would send: ${JSON.stringify(body)}`);
} else {
  try {
    const res = await fetch(`${base.replace(/\/$/, "")}/api/send`, {
      method: "POST",
      headers: { "content-type": "application/json", ...auth },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok && res.status !== 502) console.warn(`[check] notify answered ${res.status}: ${await res.text()}`);
  } catch (err) {
    console.warn(`[check] could not reach notify (non-fatal): ${err instanceof Error ? err.message : err}`);
  }
}

// 4 · local try count
const file = join(root, ".check-attempts.json");
let attempts = {};
try {
  if (existsSync(file)) attempts = JSON.parse(readFileSync(file, "utf8"));
} catch {
  attempts = {};
}
const n = pass ? 0 : (attempts[benchmark] ?? 0) + 1;
attempts[benchmark] = n;
writeFileSync(file, JSON.stringify(attempts, null, 2) + "\n");

if (pass) {
  console.log(`✓ CHECK PASS · ${benchmark}`);
  process.exit(0);
}
if (n >= MAX_TRIES) {
  console.error(`✗ STOP · ${benchmark} failed ${n} checks in a row. Do not try again: notify has alerted the operator. Report what fails, what you tried and what you need.`);
  process.exit(3);
}
console.error(`✗ CHECK FAIL · ${benchmark} · try ${n} of ${MAX_TRIES}. Fix the code, never the tests, then rerun.`);
process.exit(1);
