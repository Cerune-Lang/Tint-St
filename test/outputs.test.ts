import assert from "node:assert/strict";
import test from "node:test";
import { escapeOutput, outputBytes, Outputs } from "../src/outputs";
import type { Settings } from "../src/settings";

const options: Settings = {
  target: "x86_64-pc-windows-msvc", origins: false, nativeSsa: false,
  wrap: false, stringHeapLimit: "", arrayHeapLimit: "",
};

function checkOutput(text: string, escaped: string, bytes: number) {
  const view = escapeOutput(text);
  assert.equal(view, escaped);
  assert.equal(JSON.parse(view), text);
  assert.equal(outputBytes(text), bytes);
}

test("escaped output distinguishes empty text, newlines and literal escape sequences", () => {
  checkOutput("", '""', 0);
  checkOutput("\n", String.raw`"\n"`, 1);
  checkOutput("\\n", String.raw`"\\n"`, 2);
  checkOutput('A\0\r\n\t\\"', String.raw`"A\u0000\r\n\t\\\""`, 7);
});

test("output preserves markup, Japanese, emoji and combining marks and counts the original UTF-8", () => {
  checkOutput("<b>港😀e\u0301</b>", '"<b>港😀e\u0301</b>"', 17);
  checkOutput("é", '"é"', 2);
  checkOutput("e\u0301", '"e\u0301"', 3);
});

test("escaped output makes control characters, separators and text direction changes visible", () => {
  checkOutput("\u007f\u0080\u0085\u009f\u2028\u2029", String.raw`"\u007f\u0080\u0085\u009f\u2028\u2029"`, 13);
  checkOutput("\u061c\u200e\u200f", String.raw`"\u061c\u200e\u200f"`, 8);
  checkOutput("\u202a\u202b\u202c\u202d\u202e", String.raw`"\u202a\u202b\u202c\u202d\u202e"`, 15);
  checkOutput("\u2066\u2067\u2068\u2069", String.raw`"\u2066\u2067\u2068\u2069"`, 12);
});

test("switching views reuses the accepted output and keeps the original snapshot", () => {
  const outputs = new Outputs();
  const run = outputs.begin("vmOutput");
  const text = "港\0\r\n";
  assert.equal(run.accept({ vmOutput: text }), true);
  const saved = outputs.read("vmOutput");
  assert.ok(saved !== undefined);
  checkOutput(saved, String.raw`"港\u0000\r\n"`, 6);
  assert.equal(outputs.read("vmOutput"), text);
  assert.equal(run.current(), true);
  assert.deepEqual(outputs.snapshot(), { vmOutput: text });
});

test("a source edit or a different import directory invalidates pending work", async () => {
  const outputs = new Outputs();
  outputs.begin("vmOutput").accept({ vmOutput: "previous" });
  const run = outputs.begin("irOutput");
  const modules = outputs.begin("modules");
  outputs.notices.set("irOutput", { status: "Run", state: "working" });
  const late = Promise.resolve("old").then((irOutput) => run.accept({ irOutput }));
  outputs.reset();
  outputs.begin("irOutput").accept({ irOutput: "current" });
  assert.equal(await late, false);
  assert.equal(modules.current(), false);
  assert.equal(outputs.notices.size, 0);
  assert.deepEqual(outputs.snapshot(), { irOutput: "current" });
});

test("a repeat request removes the last success until it finishes, even for empty output", () => {
  const outputs = new Outputs();
  const first = outputs.begin("vmOutput");
  first.accept({ vmOutput: "old" });
  const next = outputs.begin("vmOutput");
  assert.equal(first.current(), false);
  assert.deepEqual(outputs.snapshot(), {});
  outputs.notices.set("vmOutput", { status: "error", state: "error" });
  assert.equal(outputs.read("vmOutput"), undefined);
  assert.equal(next.accept({ vmOutput: "" }), true);
  assert.deepEqual(outputs.snapshot(), { vmOutput: "" });
  assert.equal(outputs.notices.size, 0);
});

test("Emit replaces all generated tabs together, independent of execution and Compare", () => {
  const outputs = new Outputs();
  outputs.begin("c").accept({ c: "C", ir: "IR", ssa: "SSA" });
  const first = outputs.begin("ir");
  assert.deepEqual(outputs.snapshot(), {});
  const second = outputs.begin("llvm");
  const run = outputs.begin("ssaOutput");
  outputs.begin("cmpCAsm").accept({ cmpCAsm: "A" });
  assert.equal(second.accept({ ir: "new" }), true);
  assert.equal(first.accept({ ir: "stale" }), false);
  run.accept({ ssaOutput: "1" });
  assert.deepEqual(outputs.snapshot(), { cmpCAsm: "A", ir: "new", ssaOutput: "1" });
});

test("a target change during Emit keeps Run and drops the late assembly", () => {
  const outputs = new Outputs();
  outputs.begin("irOutput").accept({ irOutput: "1" });
  const pending = outputs.begin("ir");
  outputs.settingsChanged(options, { ...options, target: "x86_64-unknown-linux-gnu" });
  assert.equal(pending.accept({ directAsm: "windows" }), false);
  assert.deepEqual(outputs.snapshot(), { irOutput: "1" });
});

test("changing a setting only invalidates requests that use it", () => {
  for (const [change, invalid] of [
    [{ wrap: true }, []],
    [{ target: "x86_64-unknown-linux-gnu" }, ["ir"]],
    [{ origins: true }, ["ir", "cmpLir"]],
    [{ nativeSsa: true }, ["ir", "cmpLir"]],
    [{ stringHeapLimit: "0" }, ["ir", "cmpLir", "irOutput"]],
    [{ arrayHeapLimit: "64" }, ["ir", "cmpLir", "irOutput"]],
  ] as [Partial<Settings>, string[]][]) {
    const outputs = new Outputs();
    const kinds = ["ir", "cmpLir", "irOutput", "modules"] as const;
    const requests = kinds.map((kind) => outputs.begin(kind));
    outputs.settingsChanged(options, { ...options, ...change });
    requests.forEach((request, i) => {
      assert.equal(request.current(), !invalid.includes(kinds[i]));
    });
  }
});
