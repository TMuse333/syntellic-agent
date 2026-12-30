#!/usr/bin/env node
/**
 * node scripts/build-w.mjs    writes public/w.js, the script clients' sites load
 *
 * Built from src/lib/visitors/client.ts (the rules, also used on the server) and
 * browser.ts, so the rules are written once. Only TypeScript is needed, which
 * the repo already has: the types come off, each file gets its own scope, and
 * what's left is one plain ES2017 file with no imports. `npm run build` runs
 * this first. The result is committed too, and a test fails when it's older
 * than its sources.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = new URL("..", import.meta.url);
const read = (path) => readFileSync(new URL(path, root), "utf8");
export const SOURCES = ["src/lib/visitors/client.ts", "src/lib/visitors/browser.ts"];
export const RESULT = "public/w.js";

/** Stands in the first line of the result, so a stale one is seen without building. */
export function sourceHash() {
  const hash = createHash("sha256");
  for (const path of SOURCES) hash.update(read(path).replace(/\r\n/g, "\n"));
  return hash.digest("hex").slice(0, 16);
}

/** One file without its types and comments, and the names it exports. */
function plain(ts, path) {
  const { outputText } = ts.transpileModule(read(path), {
    compilerOptions: { target: ts.ScriptTarget.ES2017, module: ts.ModuleKind.ESNext, removeComments: true, isolatedModules: true },
  });
  const names = [];
  const code = outputText.replace(/^export (?=(?:const|function) (\w+))/gm, (_all, _none, at) => {
    names.push(outputText.slice(at).match(/^export (?:const|function) (\w+)/)[1]);
    return "";
  });
  return { code, names };
}

export function build(ts) {
  const [client, browser] = SOURCES.map((path) => plain(ts, path));
  const imports = /^import \{ ([\w, ]+) \} from "\.\/client";\n/m;
  const used = browser.code.match(imports);
  if (!used) throw new Error("browser.ts should import from ./client, and from nowhere else");
  const code = `/* waterline visits ${sourceHash()}. Made by scripts/build-w.mjs: don't edit. */
/* eslint-disable */
(function () {
"use strict";
const client = (function () {
${client.code}return { ${client.names.join(", ")} };
})();
const { ${used[1]} } = client;
${browser.code.replace(imports, "")}
try {
start(window, document, document.currentScript || document.querySelector("script[data-site][src*='/w.js']"));
} catch (_error) {}
})();
`;
  if (/^\s*(?:import|export)\b/m.test(code)) throw new Error("an import or export was left in w.js");
  new vm.Script(code); // throws when it doesn't parse
  return code.replace(/^[ \t]+/gm, ""); // the only text over several lines is the bar's CSS
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const ts = createRequire(import.meta.url)("typescript");
  const code = build(ts);
  const target = new URL(RESULT, root);
  const isSame = existsSync(target) && read(RESULT) === code;
  if (!isSame) writeFileSync(target, code);
  console.log(`${RESULT} ${isSame ? "is up to date" : "written"} (${(code.length / 1024).toFixed(1)} KB)`);
}
