import assert from "node:assert/strict";
import test from "node:test";
import { createWebHost } from "../src/host-web";

function pickerFile(text: string) {
  const writes: string[] = [];
  return {
    name: "main.ceru",
    writes,
    getFile: async () => ({ text: async () => text }),
    createWritable: async () => ({
      async write(value: string) { writes.push(value); },
      async close() {},
    }),
  };
}

test("another file or save dialog with the same name cannot redirect writes", async (t) => {
  const a = pickerFile("");
  const b = pickerFile("print(2);");
  const picks = [a, b];
  const picker = {
    showOpenFilePicker: async () => [picks.shift()],
    showSaveFilePicker: async ({ suggestedName }: { suggestedName: string }) => {
      assert.equal(suggestedName, "main.ceru");
      return b;
    },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: picker });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const host = createWebHost();
  const first = await host.openSource();
  const second = await host.openSource();
  assert.equal(first?.text, "");
  assert.equal(second?.text, "print(2);");
  const otherDestination = await host.saveSource("folder/main.ceru");
  await first!.write("print(1);");
  assert.deepEqual(b.writes, []);
  await otherDestination!.write("print(3);");

  picker.showSaveFilePicker = async () => { throw new DOMException("cancel", "AbortError"); };
  assert.equal(await host.saveSource("main.ceru"), null);
  assert.equal(await host.openSource(), null);
  await first!.write("print(4);");
  assert.deepEqual(a.writes, ["print(1);", "print(4);"]);
  assert.deepEqual(b.writes, ["print(3);"]);
});
