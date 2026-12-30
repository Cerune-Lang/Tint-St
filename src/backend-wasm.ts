import type {
  BackendCapabilities,
  ObserveArgs,
  TintBackend,
} from "./backend";

import type {
  Diagnostic,
  ExecutionPath,
  ExecutionResult,
  ModuleFile,
  ObservationResult,
  OutputKind,
} from "./types";

/** WASM 版が提供する出力（`capabilities()` が省略した場合の既定値）。 */
export const WASM_OUTPUTS: OutputKind[] = [
  "sources",
  "ir",
  "bytecode",
  "wat",
  "irOutput",
  "mirOutput",
  "vmOutput",
  "modules",
];

/** WASM 版が提供する実行経路（`capabilities()` が省略した場合の既定値）。 */
export const WASM_EXECUTION_PATHS: ExecutionPath[] = [
  "ir",
  "mir",
  "vm",
];

function normalizeCapabilities(
  raw: BackendCapabilities,
  module: WasmModule,
): BackendCapabilities {
  return {
    ...raw,
    modules: raw.modules && typeof module.emit_sources === "function",

    outputs: raw.outputs ?? WASM_OUTPUTS,

    executionPaths:
      raw.executionPaths ?? WASM_EXECUTION_PATHS,

    native: raw.native ?? false,

    heapLimits: raw.heapLimits ?? false,
  };
}

/**
 * `experiments/wasm`（`wasm-bindgen`）が公開する関数群です。
 * 実際の `.wasm` をビルドしたモジュールを注入して使います。
 */
export interface WasmModule {
  capabilities(): string;

  check(source: string): string;

  emit_sources?(source: string): string;

  emit_ir(source: string): string;

  emit_bytecode(source: string): string;

  emit_wat(source: string): string;

  execute(source: string, path: string): string;
}

function unsupported(name: string): never {
  throw new Error(
    `${name} is not supported by the wasm backend`,
  );
}

function moduleFiles(raw: string, sourcePath: string | null): ModuleFile[] {
  const bundle = JSON.parse(raw);
  if (
    bundle?.schema !== "cerune-sources-v1" ||
    !Array.isArray(bundle.files) ||
    bundle.files.length === 0
  ) {
    throw new Error("Invalid Cerune source bundle");
  }

  const files: ModuleFile[] = bundle.files.map((file: ModuleFile, index: number) => {
    if (
      !Number.isSafeInteger(file?.id) ||
      file.id < 0 ||
      typeof file.name !== "string" ||
      typeof file.text !== "string" ||
      (index === 0 ? file.name !== "<memory>" : !file.name.startsWith("std:"))
    ) {
      throw new Error("Invalid Cerune module file");
    }
    // The editor uses the selected name for its tab. Only source text reaches WASM.
    const name = index === 0 && sourcePath ? sourcePath : file.name;
    return { id: file.id, name, text: file.text };
  });

  // Match the HTTP and desktop response shape, including pre-alias compilers.
  if (Array.isArray(bundle.type_aliases)) {
    const byId = new Map(files.map(file => [file.id, file]));
    for (const alias of bundle.type_aliases) {
      const owner = byId.get(alias?.definition?.file);
      if (owner) (owner.typeAliases ??= []).push(alias);
    }
  }
  return files;
}

function observe(
  module: WasmModule,
  args: ObserveArgs,
): ObservationResult {
  return {
    sources: args.source,

    ir: module.emit_ir(args.source),

    bytecode: module.emit_bytecode(args.source),

    wat: module.emit_wat(args.source),

    mir: "",
    ssa: "",
    ssaMap: "",
    ssaLowered: "",
    ssaLoweredMap: "",
    manifest: "",
    c: "",
    cAsm: "",
    llvm: "",
    llvmAsm: "",
    qbe: "",
    qbeAsm: "",
    lir: "",
    directAsm: "",
    object: "",
  };
}

/**
 * ブラウザ内の Cerune（WASM）に接続するバックエンドです。
 *
 * Modules では入力したソースと同梱の標準モジュールを開けます。
 * UI は `capabilities()` に従って利用できる機能を表示します。
 */
export function createWasmBackend(
  module: WasmModule,
): TintBackend {
  return {
    capabilities: async () =>
      normalizeCapabilities(
        JSON.parse(
          module.capabilities(),
        ) as BackendCapabilities,
        module,
      ),

    check: async (source) =>
      JSON.parse(module.check(source)) as Diagnostic[],

    observe: async (args) => observe(module, args),

    execute: async (args): Promise<ExecutionResult> => ({
      output: module.execute(args.source, args.path),
    }),

    compare: async () => unsupported("compare"),

    loadModules: async (source, sourcePath) => {
      if (!module.emit_sources) return unsupported("loadModules");
      return moduleFiles(module.emit_sources(source), sourcePath);
    },

    saveSnapshot: async () =>
      unsupported("saveSnapshot"),

    listSnapshots: async () =>
      unsupported("listSnapshots"),

    readSnapshot: async () =>
      unsupported("readSnapshot"),

    deleteSnapshot: async () =>
      unsupported("deleteSnapshot"),

    diff: async () => unsupported("diff"),

    renameSource: async () =>
      unsupported("renameSource"),
  };
}

/**
 * WASM モジュールの読み込みを遅延させたバックエンドです。
 *
 * ブラウザでは WASM の初期化が非同期のため、最初の呼び出し時に
 * `load()` を一度だけ実行します。初期化に失敗した場合は、各メソッドが
 * その例外をそのまま送出します。
 */
export function createDeferredWasmBackend(
  load: () => Promise<WasmModule>,
): TintBackend {
  let pending: Promise<TintBackend> | null = null;

  const resolve = () => {
    if (!pending) {
      pending = load().then(createWasmBackend);
    }

    return pending;
  };

  return {
    capabilities: async () =>
      (await resolve()).capabilities(),

    check: async (source, sourcePath) =>
      (await resolve()).check(source, sourcePath),

    observe: async (args) =>
      (await resolve()).observe(args),

    execute: async (args) =>
      (await resolve()).execute(args),

    compare: async (args) =>
      (await resolve()).compare(args),

    loadModules: async (source, sourcePath) =>
      (await resolve()).loadModules(source, sourcePath),

    saveSnapshot: async (input) =>
      (await resolve()).saveSnapshot(input),

    listSnapshots: async () =>
      (await resolve()).listSnapshots(),

    readSnapshot: async (id) =>
      (await resolve()).readSnapshot(id),

    deleteSnapshot: async (id) =>
      (await resolve()).deleteSnapshot(id),

    diff: async (args) =>
      (await resolve()).diff(args),

    renameSource: async (path, newName) =>
      (await resolve()).renameSource(path, newName),
  };
}
