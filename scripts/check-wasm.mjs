import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";

// Run after build:pages, or point TINT_WASM_DIR at a wasm-pack web build.
const directory = process.env.TINT_WASM_DIR ||
  fileURLToPath(new URL("../public/wasm/", import.meta.url));
const wasm = await import(pathToFileURL(join(directory, "tint_wasm.js")).href);
wasm.initSync({ module: readFileSync(join(directory, "tint_wasm_bg.wasm")) });

const paths = ["ir", "mir", "vm"];

function checkOutput(source, expected) {
  assert.deepEqual(JSON.parse(wasm.check(source)), []);
  for (const path of paths) {
    assert.equal(wasm.execute(source, path), expected, path);
  }
}

test("the web build accepts indentation, empty arrays and receiver calls", () => {
  const source = `fn add(a: i64, b: i64) -> i64:
    return a + b;
let items: = array_empty::<i64>();
print(array_len(items).add(7));`;
  checkOutput(source, "7\n");
  for (const emit of [wasm.emit_ir, wasm.emit_bytecode, wasm.emit_wat]) {
    assert.ok(emit(source).length > 0, emit.name);
  }
});

test("Modules returns the editor text and transitive standard imports", () => {
  const capabilities = JSON.parse(wasm.capabilities());
  assert.equal(capabilities.modules, true);
  assert.ok(capabilities.outputs.includes("modules"));

  const source = `import "std:num::format" as fmt;
print(fmt::decimal_u64_padded(7u64, 4));`;
  const bundle = JSON.parse(wasm.emit_sources(source));
  assert.equal(bundle.schema, "cerune-sources-v1");
  const files = new Map(bundle.files.map(({ name, text }) => [name, text]));
  assert.equal(files.get("<memory>"), source);
  assert.ok(files.get("std:num::format")?.includes('import "std:ascii"'));
  assert.ok(files.get("std:ascii")?.length);
  checkOutput(source, 'Some{value: "0007"}\n');
});

test("a runtime stop keeps earlier output once and reports its source location", () => {
  const source = `print(7);
z: = 0;
print(1 / z);
print(9);`;
  for (const path of paths) {
    assert.throws(() => wasm.execute(source, path), /^7\n.*zero.*3:7.*$/, path);
  }
});
