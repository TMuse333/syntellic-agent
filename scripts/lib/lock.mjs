/**
 * THE TEST LOCK — docs/PROTOCOL.md step 5, spec: docs/specs/BUILD-LOOP.md §2.
 *
 * A lock manifest is any file named LOCK or LOCK.json in the repo (outside
 * node_modules, .git, .next). Paths inside are relative to the repo root.
 *   LOCK       one "<sha256>  <path>" per line   (notify PR 4: tests/LOCK)
 *   LOCK.json  { lockedAt, files: { path: sha }, dirs?: [folder] }   (PR 5, tests/protocol)
 * `dirs` = folders whose every file must be locked (a new file there = "unlocked").
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync, existsSync, statSync, chmodSync } from "node:fs";
import { join, posix } from "node:path";

const SKIP = new Set(["node_modules", ".git", ".next"]);
const SHA = /^[0-9a-f]{64}$/;

export function sha256File(absPath) {
  return createHash("sha256").update(readFileSync(absPath)).digest("hex");
}

export function parseManifest(relPath, text) {
  const isJson = relPath.endsWith(".json");
  if (isJson) {
    const j = JSON.parse(text);
    if (!j || typeof j !== "object" || !j.files || typeof j.files !== "object" || Array.isArray(j.files)) {
      throw new Error(`${relPath}: "files" object missing`);
    }
    const files = {};
    for (const [p, h] of Object.entries(j.files)) {
      if (typeof h !== "string" || !SHA.test(h)) throw new Error(`${relPath}: bad hash for ${p}`);
      files[p] = h;
    }
    const dirs = Array.isArray(j.dirs) ? j.dirs.filter((d) => typeof d === "string") : [];
    return { path: relPath, format: "json", files, dirs };
  }
  const files = {};
  text.split("\n").forEach((raw, i) => {
    const line = raw.trim();
    if (!line) return;
    const m = line.match(/^([0-9a-fA-F]{64})\s+(.+)$/);
    if (!m) throw new Error(`${relPath}:${i + 1}: expected "<sha256>  <path>"`);
    files[m[2].trim()] = m[1].toLowerCase();
  });
  return { path: relPath, format: "lines", files, dirs: [] };
}

export function findManifests(root) {
  const out = [];
  const walk = (rel) => {
    for (const ent of readdirSync(join(root, rel), { withFileTypes: true })) {
      if (SKIP.has(ent.name)) continue;
      const r = rel ? posix.join(rel, ent.name) : ent.name;
      if (ent.isDirectory()) walk(r);
      else if (ent.isFile() && (ent.name === "LOCK" || ent.name === "LOCK.json")) out.push(r);
    }
  };
  walk("");
  return out.sort();
}

function filesIn(root, dir) {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => posix.join(dir, e.name));
}

export function verifyManifest(root, manifest) {
  const problems = [];
  for (const [file, want] of Object.entries(manifest.files)) {
    const abs = join(root, file);
    if (!existsSync(abs)) problems.push({ file, kind: "missing" });
    else if (sha256File(abs) !== want) problems.push({ file, kind: "changed" });
  }
  for (const dir of manifest.dirs) {
    for (const f of filesIn(root, dir)) {
      if (f === manifest.path || manifest.files[f]) continue;
      problems.push({ file: f, kind: "unlocked" });
    }
  }
  return { ok: problems.length === 0, problems };
}

export function verifyAll(root) {
  const manifests = findManifests(root).map((p) => {
    let m;
    try {
      m = parseManifest(p, readFileSync(join(root, p), "utf8"));
    } catch (err) {
      return { path: p, ok: false, problems: [{ file: p, kind: "unreadable", error: String(err?.message ?? err) }] };
    }
    return { path: p, ...verifyManifest(root, m) };
  });
  return { ok: manifests.every((m) => m.ok), manifests };
}

export function writeManifest(root, relPath, dirs) {
  const files = {};
  for (const d of dirs) {
    for (const f of filesIn(root, d).sort()) {
      if (f === relPath) continue;
      files[f] = sha256File(join(root, f));
    }
  }
  const body = { lockedAt: new Date().toISOString().slice(0, 10), files, dirs: [...dirs] };
  writeFileSync(join(root, relPath), JSON.stringify(body, null, 2) + "\n");
  return { path: relPath, format: "json", files, dirs: [...dirs] };
}

export function seal(root, manifest) {
  let n = 0;
  for (const file of Object.keys(manifest.files)) {
    const abs = join(root, file);
    if (!existsSync(abs) || !statSync(abs).isFile()) continue;
    chmodSync(abs, 0o444);
    n++;
  }
  return n;
}

/**
 * Thomas's approval (docs/DEV-PAGE.md): a locked file counts only if notify
 * holds an approval for its exact SHA-256. `approved` = the set of approved
 * fingerprints notify returned. Pure; check.mjs does the fetch.
 */
export function lockedFiles(manifests) {
  const out = {};
  for (const m of manifests) for (const [p, h] of Object.entries(m.files ?? {})) out[p] = h;
  return out;
}

export function unapprovedFiles(files, approved) {
  return Object.entries(files)
    .filter(([, h]) => !approved.has(h))
    .map(([p, h]) => ({ file: p, sha256: h }));
}
