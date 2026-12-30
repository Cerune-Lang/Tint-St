import test from "node:test";
import assert from "node:assert/strict";

import {
  createDeferredWasmBackend,
  createWasmBackend,
  WASM_EXECUTION_PATHS,
  WASM_OUTPUTS,
  type WasmModule,
} from "../src/backend-wasm";

import type { ObserveArgs } from "../src/backend";
import { createImportResolver, parseImports } from "../src/imports";

function fakeModule(
  overrides: Partial<WasmModule> = {},
): WasmModule {
  return {
    capabilities: () =>
      JSON.stringify({
        check: true,
        observe: true,
        execute: true,
        compare: false,
        modules: true,
        snapshots: false,
        rename: false,
      }),

    check: (source) =>
      source.includes("missing")
        ? '[{"line":1,"column":7,"message":"unknown binding","severity":"error"}]'
        : "[]",

    emit_sources: (text) => JSON.stringify({
      schema: "cerune-sources-v1",
      files: [{ id: 0, name: "<memory>", text }],
    }),

    emit_ir: () => "; Cerune IR v0.2\nprint\n",

    emit_bytecode: () => "bytecode\n",

    emit_wat: () => "(module)\n",

    execute: (source, path) => `${path}:${source}\n`,

    ...overrides,
  };
}

const observeArgs: ObserveArgs = {
  source: "x: i64 = 1;",
  sourcePath: null,
  target: "x86_64-unknown-linux-gnu",
  annotateOrigins: false,
  nativeSsa: false,
  stringHeapLimit: null,
  arrayHeapLimit: null,
};

test("reports the capabilities exposed by the wasm module", async () => {
  const backend = createWasmBackend(fakeModule());

  assert.deepEqual(await backend.capabilities(), {
    check: true,
    observe: true,
    execute: true,
    compare: false,
    modules: true,
    snapshots: false,
    rename: false,

    outputs: WASM_OUTPUTS,
    executionPaths: WASM_EXECUTION_PATHS,
    native: false,
    heapLimits: false,
  });
});

test("keeps capability details reported by the wasm module", async () => {
  const backend = createWasmBackend(
    fakeModule({
      capabilities: () =>
        JSON.stringify({
          check: true,
          observe: true,
          execute: true,
          compare: false,
          modules: false,
          snapshots: false,
          rename: false,
          outputs: ["ir"],
          executionPaths: ["ir"],
          native: true,
          heapLimits: true,
        }),
    }),
  );

  const capabilities = await backend.capabilities();

  assert.deepEqual(capabilities.outputs, ["ir"]);
  assert.deepEqual(capabilities.executionPaths, ["ir"]);
  assert.equal(capabilities.native, true);
  assert.equal(capabilities.heapLimits, true);
});

test("parses diagnostics from the wasm module", async () => {
  const backend = createWasmBackend(fakeModule());

  assert.deepEqual(await backend.check("print(missing);", null), [
    {
      line: 1,
      column: 7,
      message: "unknown binding",
      severity: "error",
    },
  ]);

  assert.deepEqual(
    await backend.check("x: i64 = 1;", null),
    [],
  );
});

test("fills the supported observation outputs only", async () => {
  const backend = createWasmBackend(fakeModule());

  const observation = await backend.observe(observeArgs);

  assert.equal(observation.sources, "x: i64 = 1;");
  assert.equal(observation.ir, "; Cerune IR v0.2\nprint\n");
  assert.equal(observation.bytecode, "bytecode\n");
  assert.equal(observation.wat, "(module)\n");

  assert.equal(observation.llvm, "");
  assert.equal(observation.object, "");
  assert.equal(observation.manifest, "");
});

test("loads only the editor text and bundled standard modules, including nested imports", async () => {
  const source = 'import "std:num::format" as fmt; print(fmt::decimal_u64(7u64));';
  const files = [
    { id: 1, name: "<memory>", text: source },
    { id: 2, name: "std:num::format", text: 'import "std:option" as opt;' },
    { id: 3, name: "std:option", text: "// Option" },
  ];
  const backend = createDeferredWasmBackend(async () =>
    fakeModule({
      emit_sources(...args) {
        assert.deepEqual(args, [source]);
        return JSON.stringify({ schema: "cerune-sources-v1", files });
      },
    }),
  );

  assert.deepEqual(await backend.loadModules(source, null), files);
  const named = await backend.loadModules(source, "packet_log.ceru");
  assert.equal(named[0].name, "packet_log.ceru");
  const resolve = createImportResolver(named);
  for (const [from, to] of [[0, 1], [1, 2]]) {
    const [entry] = parseImports(named[from].text);
    assert.deepEqual(resolve(named[from].name, entry.path), files[to]);
  }
});

test("keeps type aliases on the declaring module, including an anonymous entry", async () => {
  const source = "type Mass = i64; x: Mass = 1;";
  const alias = {
    name: "Mass", public: false,
    definition: { file: 0, start: 5, end: 9 },
    target: { file: 0, start: 12, end: 15 },
    uses: [{ file: 0, start: 20, end: 24 }],
  };
  const backend = createWasmBackend(fakeModule({
    emit_sources: text => JSON.stringify({
      schema: "cerune-sources-v1",
      files: [{ id: 0, name: "<memory>", text }],
      type_aliases: [alias],
    }),
  }));
  const files = await backend.loadModules(source, "weights.ceru");
  assert.deepEqual(files, [{ id: 0, name: "weights.ceru", text: source, typeAliases: [alias] }]);
});

test("rejects malformed bundles and names outside the in-memory sources", async () => {
  const entry = { id: 0, name: "<memory>", text: "print(7);" };
  const schema = "cerune-sources-v1";
  for (const bundle of [
    { schema: "unexpected", files: [entry] },
    { schema, files: [] },
    { schema, files: [{ ...entry, text: null }] },
    { schema, files: [entry, { id: 2, name: "local.ceru", text: "" }] },
  ]) {
    const backend = createWasmBackend(fakeModule({ emit_sources: () => JSON.stringify(bundle) }));
    await assert.rejects(backend.loadModules(entry.text, null), /Invalid Cerune/);
  }
});

test("keeps Modules unavailable with older wasm builds", async () => {
  const backend = createWasmBackend(fakeModule({ emit_sources: undefined }));
  assert.equal((await backend.capabilities()).modules, false);
  await assert.rejects(backend.loadModules("", null), /loadModules is not supported/);
});

test("executes through the requested path", async () => {
  const backend = createWasmBackend(fakeModule());

  const result = await backend.execute({
    source: "print(1);",
    sourcePath: null,
    path: "vm",
    stringHeapLimit: null,
    arrayHeapLimit: null,
  });

  assert.equal(result.output, "vm:print(1);\n");
});

test("defers loading the wasm module until the first call", async () => {
  let loads = 0;

  const backend = createDeferredWasmBackend(async () => {
    loads += 1;
    return fakeModule();
  });

  assert.equal(loads, 0);

  assert.deepEqual(await backend.check("x: i64 = 1;", null), []);
  await backend.capabilities();
  await backend.execute({
    source: "print(1);",
    sourcePath: null,
    path: "vm",
    stringHeapLimit: null,
    arrayHeapLimit: null,
  });

  assert.equal(loads, 1);
});

test("surfaces wasm initialization errors through every method", async () => {
  const backend = createDeferredWasmBackend(async () => {
    throw new Error("init failed");
  });

  await assert.rejects(backend.capabilities(), /init failed/);
  await assert.rejects(backend.check("x", null), /init failed/);
  await assert.rejects(backend.loadModules("x", null), /init failed/);
});

test("rejects the features the wasm backend cannot provide", async () => {
  const backend = createWasmBackend(fakeModule());

  await assert.rejects(
    backend.compare({
      source: "",
      sourcePath: null,
      kind: "lir",
      annotateOrigins: false,
      nativeSsa: false,
      stringHeapLimit: null,
      arrayHeapLimit: null,
    }),
    /compare is not supported/,
  );

  await assert.rejects(
    backend.saveSnapshot({
      label: "l",
      target: "t",
      source: "",
      outputs: {},
    }),
    /saveSnapshot is not supported/,
  );

  await assert.rejects(
    backend.diff({
      left: "a",
      right: "b",
      leftLabel: "l",
      rightLabel: "r",
    }),
    /diff is not supported/,
  );

  await assert.rejects(
    backend.renameSource("a.ceru", "b.ceru"),
    /renameSource is not supported/,
  );
});
