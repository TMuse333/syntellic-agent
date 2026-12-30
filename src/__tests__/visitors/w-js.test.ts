import { describe, it } from "vitest";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("../../..", import.meta.url));
const read = (path: string) => readFileSync(join(root, path), "utf8");
const script = read("public/w.js");

describe("public/w.js", () => {
  it("is built from the sources as they are now (if not: npm run build:w)", () => {
    const hash = createHash("sha256");
    for (const path of ["src/lib/visitors/client.ts", "src/lib/visitors/browser.ts"]) hash.update(read(path).replace(/\r\n/g, "\n"));
    assert.equal(script.match(/^\/\* waterline visits ([0-9a-f]{16})\./)?.[1], hash.digest("hex").slice(0, 16));
  });

  it("is one small plain script: no imports, and nothing newer than ES2017", () => {
    assert.doesNotThrow(() => new vm.Script(script));
    assert.doesNotMatch(script, /^\s*(?:import|export)\b|\brequire\(/m);
    assert.doesNotMatch(script, /\?\.[a-z(\[]|\?\?|\(\?<[=!]|catch \{|\.\.\.[a-z]+\s*[,}]/i);
    assert.ok(script.length < 16_000, `${script.length} characters`);
  });

  it("does nothing at all, and doesn't throw, on a page it wasn't made for", () => {
    const context = vm.createContext({ window: {}, document: { currentScript: null, querySelector: () => null } });
    assert.doesNotThrow(() => vm.runInContext(script, context));
    assert.deepEqual(Object.keys(context), ["window", "document"]);
  });
});
