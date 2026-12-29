import assert from "node:assert/strict";
import test from "node:test";
import { Outputs } from "../src/outputs";
import type { Settings } from "../src/settings";

const options: Settings = {
  target: "x86_64-pc-windows-msvc", origins: false, nativeSsa: false,
  wrap: false, stringHeapLimit: "", arrayHeapLimit: "",
};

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
