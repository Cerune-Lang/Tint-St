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

test("an indented binding-else skips malformed and out-of-range rows", () => {
  const source = `import "std:num" as num;

fn total() -> i64:
    mut sum: i64 = 0;
    for (text: string in ["12", "pending", "9223372036854775808", "-5"]):
        num::ParseI64::Value { value: n } = num::parse_i64(text) else:
            print("skipped");
            continue;
        sum = sum + n;
    return sum;

print(total());`;
  checkOutput(source, "skipped\nskipped\n7\n");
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

test("scalar traversal locates the moon by UTF-8 byte offsets", () => {
  const source = String.raw`import "std:string::scalars" as s;
import "std:string" as str;

const LABEL: string = "港のCafe\u{301}🌙";
const MOON: u32 = 127769;

fn visit(count: i64, item: s::Scalar) -> i64:
    if (item.value == MOON):
        print((item.start, item.end));
        print(str::slice(LABEL, item.start, item.end));
    return count + 1;

print(s::fold(LABEL, 0, fn visit));
print(s::next(LABEL, 13));`;
  const { files } = JSON.parse(wasm.emit_sources(source));
  assert.ok(files.some(file => file.name === "std:string::scalars" && file.kind === "standard"));
  // The combining accent counts as one scalar. Byte 13 is inside the moon.
  checkOutput(source, '(12, 16)\nSome{value: "🌙"}\n8\nInside{}\n');
});

function usageExample(module) {
  function read(language) {
    const url = new URL(`../docs/reference/usage.${language}.md`, import.meta.url);
    const guide = readFileSync(url, "utf8").replaceAll("\r\n", "\n");
    const samples = [...guide.matchAll(/^```cerune\n([\s\S]*?)\n```$/gm)]
      .map(match => match[1])
      .filter(source => source.startsWith(`import "std:collections::${module}"`));
    assert.equal(samples.length, 1, `expected one ${module} example in ${url.pathname}`);
    return samples[0];
  }
  const source = read("ja");
  assert.equal(source, read("en"));
  return source;
}

test("borrow the occupied slots in a record before checking the whole tray", () => {
  const source = usageExample("search");
  assert.match(wasm.emit_ir(source), /array\.borrow-fixed\(%tray@\d+\.grams, 3\)/);
  checkOutput(source, "None{}\nSome{value: 2}\n");
  checkOutput(source.replace("count: 2", "count: 3"), "Some{value: 2}\nSome{value: 2}\n");
});

test("both usage guides show the same parcel filter and its empty result", () => {
  const source = usageExample("transform");
  const { files, type_aliases } = JSON.parse(wasm.emit_sources("// 港🌙\n" + source));
  assert.ok(files.some(({ name }) => name === "std:collections::transform"));
  const grams = type_aliases.find(alias => alias.name === "Grams");
  const text = ({ file, start, end }) => {
    assert.equal(file, files[0].id);
    return Buffer.from(files[0].text).subarray(start, end).toString();
  };
  assert.equal(text(grams.definition), "Grams");
  assert.equal(text(grams.target), "i64");
  assert.deepEqual(grams.uses.map(text), ["Grams", "Grams"]);
  assert.match(wasm.emit_ir(source), /^fn .*heavy.*weight.*\bi64\b/m);
  checkOutput(source, "[620, 550]\n");
  checkOutput(source.replace("weight > 500", "weight > 700"), "none\n");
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
