#!/usr/bin/env node
/**
 * node scripts/test-lock.mjs                      verify every LOCK / LOCK.json; exit 1 on any problem
 * node scripts/test-lock.mjs --seal               verify, then make every locked file read-only
 * node scripts/test-lock.mjs --write <manifest> <dir> [<dir>...]
 *                                                 TEST WRITER ONLY: (re)lock those folders
 * Spec: docs/specs/BUILD-LOOP.md §2. A build agent never runs --write.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { verifyAll, writeManifest, parseManifest, seal, findManifests } from "./lib/lock.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);

if (args[0] === "--write") {
  const [, manifest, ...dirs] = args;
  if (!manifest || !manifest.endsWith("LOCK.json") || dirs.length === 0) {
    console.error("usage: --write <path/LOCK.json> <dir> [<dir>...]");
    process.exit(2);
  }
  const m = writeManifest(root, manifest, dirs);
  console.log(`locked ${Object.keys(m.files).length} file(s) → ${manifest}`);
  process.exit(0);
}

const res = verifyAll(root);
if (res.manifests.length === 0) console.log("no lock manifests found");
for (const m of res.manifests) {
  if (m.ok) console.log(`ok       ${m.path}`);
  else for (const p of m.problems) console.error(`${p.kind.toUpperCase().padEnd(8)} ${p.file}   (${m.path})`);
}
if (!res.ok) {
  console.error("✗ LOCK BROKEN — a changed locked test is a failed build (docs/PROTOCOL.md step 5)");
  process.exit(1);
}
console.log(`✓ ${res.manifests.length} lock manifest(s) intact`);

if (args.includes("--seal")) {
  let n = 0;
  for (const p of findManifests(root)) n += seal(root, parseManifest(p, readFileSync(join(root, p), "utf8")));
  console.log(`sealed ${n} locked file(s) read-only`);
}
