import {
  EditorView,
} from "@codemirror/view";

import {
  Compartment,
  StateEffect,
  type EditorState,
} from "@codemirror/state";

import {
  forceLinting,
  lintGutter,
  linter,
} from "@codemirror/lint";

import {
  minimalSetup,
} from "codemirror";

import {
  createTauriBackend,
  createTauriHost,
} from "./backend-tauri";

import { escapeOutput, outputBytes, Outputs } from "./outputs";
import { createHttpBackend } from "./backend-http";

import { createDeferredWasmBackend } from "./backend-wasm";

import { createWebHost } from "./host-web";

import { loadWasmModule } from "./wasm-loader";

import {
  detectEnvironment,
  isTauriRuntime,
} from "./environment";

import type {
  BackendCapabilities,
  TintBackend,
} from "./backend";

import type { TintHost } from "./host";

import {
  ceruneHighlighting,
  ceruneLanguage,
} from "./cerune-language";

import {
  buildByteToChar,
  charRangeForBytes,
  isInstructionLine,
  parseOriginAnnotations,
  type OriginAnnotation,
} from "./origins";

import {
  createImportResolver,
  moduleKey,
  parseImports,
  sourceFilePath,
  tabKey,
} from "./imports";

import { createAliasRows, type ModuleLocation } from "./module-aliases";
import { createDocumentCheck, cursorLocation, diagnosticOffsets } from "./diagnostics";

import {
  readSettings,
  writeSettings,
  type Settings,
} from "./settings";

import {
  backendAvailable,
  executionPathForOutput,
  groupForOutput,
  outputAvailable,
  unavailableReason,
  type OutputGroup,
} from "./capabilities";

import type {
  ModuleFile,
  OpenFile,
  OutputKind,
  SnapshotMeta,
  Target,
} from "./types";

const environment = detectEnvironment(
  window.location.search,
  isTauriRuntime(),
);

const backend: TintBackend =
  environment.kind === "http"
    ? createHttpBackend({
        baseUrl: environment.serverUrl,
        token: environment.token,
      })
    : environment.kind === "wasm"
      ? createDeferredWasmBackend(() =>
          loadWasmModule(document.baseURI),
        )
      : createTauriBackend();

const host: TintHost =
  environment.kind === "tauri"
    ? createTauriHost()
    : createWebHost();

const outputs = new Outputs();
const inspection = document.querySelector<HTMLElement>("#output-inspection")!;
const byteCount = document.querySelector<HTMLElement>("#output-bytes")!;
const escapes = document.querySelector<HTMLInputElement>("#escape-output-toggle")!;
let viewVersion = 0;

function resetOutputs() {
  outputs.reset();
  loadedModules = null;
  showOutput(activeOutput);
}

const initialSource = `integer: i64 = 1 + 2;
single: f32 = 0.1 + 0.2;
double: f64 = 0.1 + 0.2;
inferred: infer = single + single;

print(integer);
print(single);
print(double);
print(inferred);`;

let activeOutput: OutputKind = "ir";
let activeGroup = "pipeline";
let activeBackend = "c";
let currentPath: string | null = null;

const openFiles = new Map<string, OpenFile>();

const outputNotices = outputs.notices;

let untitled: OpenFile = { path: "", name: "Untitled.ceru", text: initialSource };

let loadedModules: ModuleFile[] | null = null;

let sourceView:
  | EditorView
  | null = null;

function selectedTarget(): Target {
  const element =
    document.querySelector<HTMLSelectElement>(
      "#target-select",
    );

  if (!element) {
    throw new Error(
      "target selector not found",
    );
  }

  return element.value as Target;
}

function sourceText(): string {
  if (!sourceView) {
    throw new Error(
      "source editor not initialized",
    );
  }

  return sourceView.state.doc.toString();
}

function outputElement(): HTMLElement {
  const element =
    document.querySelector<HTMLElement>(
      "#output",
    );

  if (!element) {
    throw new Error(
      "output view not found",
    );
  }

  return element;
}

function setStatus(
  text: string,
  state:
    | "ready"
    | "working"
    | "error" = "ready",
) {
  const statusText =
    document.querySelector<HTMLElement>(
      "#status-text",
    );

  const statusDot =
    document.querySelector<HTMLElement>(
      "#status-dot",
    );

  if (statusText) {
    statusText.textContent = text;
  }

  if (statusDot) {
    statusDot.dataset.state = state;
  }
}

function setDiagnosticStatus(
  count: number | null,
) {
  const element =
    document.querySelector<HTMLElement>(
      "#diagnostic-count",
    );

  if (!element) {
    return;
  }

  if (count === null) {
    element.textContent = "";
    element.dataset.state = "unknown";
    return;
  }

  if (count === 0) {
    element.textContent = "No problems";
    element.dataset.state = "ok";
    return;
  }

  element.textContent =
    count === 1
      ? "1 problem"
      : `${count} problems`;

  element.dataset.state = "error";
}

function compareKindForOutput(
  kind: OutputKind,
): string | null {
  switch (kind) {
    case "cmpLir":
      return "lir";

    case "cmpDirectAsm":
      return "directAsm";

    case "cmpObject":
      return "object";

    case "cmpLlvm":
      return "llvm";

    case "cmpLlvmAsm":
      return "llvmAsm";

    case "cmpQbe":
      return "qbe";

    case "cmpQbeAsm":
      return "qbeAsm";

    case "cmpCAsm":
      return "cAsm";

    default:
      return null;
  }
}

interface OriginLine {
  span: HTMLSpanElement;
  start: number;
  end: number;
}

let currentOriginLines: OriginLine[] = [];

function renderOutput(
  kind: OutputKind,
  text: string,
) {
  const container = outputElement();

  container.textContent = "";

  currentOriginLines = [];

  const navigable =
    kind === "llvm" || kind === "directAsm";

  if (!navigable || !text.includes("cerune-origin:")) {
    container.textContent = text;
    return;
  }

  const annotations =
    parseOriginAnnotations(text);

  if (annotations.length === 0) {
    container.textContent = text;
    return;
  }

  const byteToChar = buildByteToChar(
    sourceText(),
  );

  const byLine = new Map(
    annotations.map((annotation) => [
      annotation.line,
      annotation,
    ]),
  );

  const lines = text.split("\n");

  const fragment =
    document.createDocumentFragment();

  let last: OriginAnnotation | null = null;

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];

    const span = document.createElement("span");

    span.textContent = line;

    span.className = "output-line";

    const annotation = byLine.get(index);

    if (annotation) {
      last = annotation;
    }

    if (last && isInstructionLine(line)) {
      const { from: start, to: end } =
        charRangeForBytes(
          byteToChar,
          last.start,
          last.end,
        );

      span.classList.add("origin");

      span.dataset.from = String(start);

      span.dataset.to = String(end);

      span.title =
        `node ${last.node} · bytes ${last.start}..${last.end}`;

      currentOriginLines.push({
        span,
        start,
        end,
      });
    }

    fragment.append(span);

    fragment.append(document.createTextNode("\n"));
  }

  container.append(fragment);

  updateOriginHighlight();
}

function updateOriginHighlight() {
  if (
    currentOriginLines.length === 0 ||
    !sourceView
  ) {
    return;
  }

  const head =
    sourceView.state.selection.main.head;

  for (const entry of currentOriginLines) {
    if (!entry.span.isConnected) {
      continue;
    }

    entry.span.classList.toggle(
      "highlight",
      head >= entry.start && head <= entry.end,
    );
  }
}

function jumpToOrigin(element: HTMLElement) {
  if (!sourceView) {
    return;
  }

  const from = Number(element.dataset.from);

  const to = Number(element.dataset.to);

  if (!Number.isFinite(from)) {
    return;
  }

  const doc = sourceView.state.doc;

  const anchor = Math.min(
    Math.max(from, 0),
    doc.length,
  );

  const head = Math.min(
    Math.max(
      Number.isFinite(to) ? to : anchor,
      anchor,
    ),
    doc.length,
  );

  sourceView.dispatch({
    selection: { anchor, head },
    scrollIntoView: true,
  });

  sourceView.focus();
}

// Display the string returned by the backend. Snapshots and comparisons
// keep reading the original string from Outputs.
function displayExecution(text: string) {
  currentOriginLines = [];
  outputElement().textContent = escapes.checked
    ? escapeOutput(text)
    : text || "Completed without output.";
}

function showNotice(
  label: string,
  group: OutputGroup,
) {
  inspection.hidden = true;
  currentOriginLines = [];

  outputElement().textContent =
    `${label}: ${unavailableReason(group)}`;

  setStatus("Unavailable");
}

function showUnavailableNotice(kind: OutputKind) {
  showNotice(
    outputLabelForKind(kind),
    groupForOutput(kind),
  );
}

function showOutput(
  kind: OutputKind,
) {
  const tab =
    document.querySelector<HTMLButtonElement>(
      `.tab[data-output="${kind}"]`,
    );

  // バックエンドが提供しない出力は選択せず、理由を表示します。
  if (tab?.classList.contains("unavailable")) {
    showUnavailableNotice(kind);
    return;
  }

  viewVersion++;
  activeOutput = kind;
  inspection.hidden = true;

  document
    .querySelectorAll<HTMLButtonElement>(
      ".tab",
    )
    .forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.output === kind,
      );
    });

  const notice = outputNotices.get(kind);

  if (notice) {
    renderOutput(kind, notice.detail ?? notice.status);
    setStatus(notice.status, notice.state);
    return;
  }

  setStatus("Ready");

  if (kind === "modules") {
    renderModules();
    return;
  }

  const text = outputs.read(kind);
  if (text !== undefined) {
    if (executionPathForOutput(kind)) {
      const bytes = outputBytes(text);
      byteCount.textContent = `${bytes} ${bytes === 1 ? "byte" : "bytes"} · UTF-8`;
      inspection.hidden = false;
      displayExecution(text);
    } else {
      renderOutput(kind, text);
    }
    return;
  }

  currentOriginLines = [];

  outputElement().textContent =
    executionPathForOutput(kind)
      ? "Press Run to execute this path."
      : "Press Emit to generate code.";
}

function showBackend(
  backend: string,
) {
  if (activeGroup !== "backends") {
    return;
  }

  activeBackend = backend;


  document
    .querySelectorAll<HTMLButtonElement>(
      ".backend-tab",
    )
    .forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.backend === backend,
      );
    });

  const tabs =
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        '.tab[data-group="backends"]',
      ),
    );

  tabs.forEach((button) => {
    button.hidden =
      button.dataset.backend !== backend;
  });

  const activeTab =
    tabs.find(
      (button) =>
        button.dataset.backend === backend &&
        button.dataset.output === activeOutput &&
        !button.classList.contains("unavailable"),
    );

  if (activeTab) {
    return;
  }

  const firstTab =
    tabs.find(
      (button) =>
        button.dataset.backend === backend &&
        !button.classList.contains("unavailable"),
    );

  if (firstTab?.dataset.output) {
    showOutput(
      firstTab.dataset.output as OutputKind,
    );

    return;
  }

  // このバックエンドの出力がすべて非対応の場合は理由を表示します。
  const label =
    document
      .querySelector<HTMLButtonElement>(
        `.backend-tab[data-backend="${backend}"]`,
      )
      ?.textContent?.trim() ?? backend;

  showNotice(label, "backends");
}

function showGroup(
  group: string,
) {
  activeGroup = group;

  const emitButton =
    document.querySelector<HTMLButtonElement>(
      "#emit-button",
    );

  const runButton =
    document.querySelector<HTMLButtonElement>(
      "#run-button",
    );

  if (emitButton) {
    emitButton.hidden =
      group === "execution";
  }

  if (runButton) {
    runButton.hidden =
      group !== "execution";
  }

  const backendGroups =
    document.querySelector<HTMLElement>(
      ".backend-groups",
    );

  if (backendGroups) {
    backendGroups.hidden =
      group !== "backends";
  }

  document
    .querySelectorAll<HTMLButtonElement>(
      ".group-tab",
    )
    .forEach((button) => {
      button.classList.toggle(
        "active",
        button.dataset.group === group,
      );
    });

  const tabs =
    Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        ".tab",
      ),
    );

  if (group === "backends") {
    tabs.forEach((button) => {
      button.hidden =
        button.dataset.group !== "backends" ||
        button.dataset.backend !== activeBackend;
    });

    showBackend(activeBackend);
    return;
  }

  tabs.forEach((button) => {
    button.hidden =
      button.dataset.group !== group;
  });

  const firstTab =
    tabs.find(
      (button) =>
        button.dataset.group === group &&
        !button.classList.contains("unavailable"),
    );

  if (firstTab?.dataset.output) {
    showOutput(
      firstTab.dataset.output as OutputKind,
    );

    return;
  }

  showNotice(
    document
      .querySelector<HTMLButtonElement>(
        `.group-tab[data-group="${group}"]`,
      )
      ?.textContent?.trim() ?? group,
    group as OutputGroup,
  );
}

function annotateOrigins(): boolean {
  const element =
    document.querySelector<HTMLInputElement>(
      "#origins-toggle",
    );

  if (!element) {
    throw new Error(
      "origins toggle not found",
    );
  }

  return element.checked;
}

function nativeSsa(): boolean {
  const element =
    document.querySelector<HTMLInputElement>(
      "#native-ssa-toggle",
    );

  return element?.checked ?? false;
}

function heapLimit(
  selector: string,
): string | null {
  const element =
    document.querySelector<HTMLInputElement>(
      selector,
    );

  if (!element) {
    return null;
  }

  const value = element.value.trim();

  return value.length > 0 ? value : null;
}

function heapArgs(): {
  stringHeapLimit: string | null;
  arrayHeapLimit: string | null;
} {
  return {
    stringHeapLimit: heapLimit(
      "#string-heap-limit",
    ),
    arrayHeapLimit: heapLimit(
      "#array-heap-limit",
    ),
  };
}

function currentSettings(): Settings {
  return {
    target: selectedTarget(),
    origins: annotateOrigins(),
    nativeSsa: nativeSsa(),
    wrap: wrapEnabled(),
    stringHeapLimit:
      heapLimit("#string-heap-limit") ?? "",
    arrayHeapLimit:
      heapLimit("#array-heap-limit") ?? "",
  };
}

function applySettings(
  settings: Partial<Settings>,
) {
  if (settings.target) {
    const select =
      document.querySelector<HTMLSelectElement>(
        "#target-select",
      );

    if (select) {
      select.value = settings.target;
    }
  }

  if (typeof settings.origins === "boolean") {
    const toggle =
      document.querySelector<HTMLInputElement>(
        "#origins-toggle",
      );

    if (toggle) {
      toggle.checked = settings.origins;
    }
  }

  if (typeof settings.nativeSsa === "boolean") {
    const toggle =
      document.querySelector<HTMLInputElement>(
        "#native-ssa-toggle",
      );

    if (toggle) {
      toggle.checked = settings.nativeSsa;
    }
  }

  if (typeof settings.wrap === "boolean") {
    const toggle =
      document.querySelector<HTMLInputElement>(
        "#wrap-toggle",
      );

    if (toggle) {
      toggle.checked = settings.wrap;
    }
  }

  applyWrap();

  if (typeof settings.stringHeapLimit === "string") {
    const input =
      document.querySelector<HTMLInputElement>(
        "#string-heap-limit",
      );

    if (input) {
      input.value = settings.stringHeapLimit;
    }
  }

  if (typeof settings.arrayHeapLimit === "string") {
    const input =
      document.querySelector<HTMLInputElement>(
        "#array-heap-limit",
      );

    if (input) {
      input.value = settings.arrayHeapLimit;
    }
  }
}

function bindSettingsPersistence() {
  let previous = currentSettings();
  function saveSettings() {
    const settings = currentSettings();
    if (outputs.settingsChanged(previous, settings)) showOutput(activeOutput);
    previous = settings;
    writeSettings(settings);
  }

  const selectors = [
    "#target-select",
    "#origins-toggle",
    "#native-ssa-toggle",
    "#wrap-toggle",
    "#string-heap-limit",
    "#array-heap-limit",
  ];

  selectors.forEach((selector) => {
    const element =
      document.querySelector(selector);

    if (!element) {
      return;
    }

    element.addEventListener(
      "change",
      saveSettings,
    );

    element.addEventListener(
      "input",
      saveSettings,
    );
  });
}

function setEditorText(text: string) {
  // Switching between empty tabs keeps Text.empty and emits no document change.
  if (sourceView?.state.doc.length === 0 && text.length === 0) {
    refreshSourcePath();
    return;
  }
  sourceView?.dispatch({
    changes: {
      from: 0,
      to: sourceView.state.doc.length,
      insert: text,
    },
  });
}

function refreshFileTabs() {
  const container =
    document.querySelector<HTMLElement>(
      "#file-tabs",
    );

  if (!container) {
    return;
  }

  container.textContent = "";

  const entries: OpenFile[] = [];

  if (currentPath === null) {
    entries.push(untitled);
  }

  for (const file of openFiles.values()) {
    entries.push(file);
  }

  for (const file of entries) {
    const key = file.path;

    const button =
      document.createElement("button");

    button.type = "button";

    button.className = "file-tab";

    button.classList.toggle(
      "active",
      (currentPath ?? "") === key,
    );

    const label =
      document.createElement("span");

    label.textContent = file.name;

    button.append(label);

    if (key !== "") {
      const close =
        document.createElement("span");

      close.className = "file-tab-close";

      close.textContent = "×";

      close.title = "Close";

      close.addEventListener(
        "click",
        (event) => {
          event.stopPropagation();
          closeFile(key);
        },
      );

      button.append(close);
    }

    button.addEventListener("click", () => {
      switchToFile(key);
    });

    container.append(button);
  }
}

function switchToFile(key: string) {
  if (!sourceView) {
    return;
  }

  const currentKey = currentPath ?? "";

  if (currentKey === key) {
    return;
  }

  if (currentKey === "") {
    untitled.text = sourceText();
  } else {
    const file = openFiles.get(currentKey);

    if (file) {
      file.text = sourceText();
    }
  }

  if (key === "") {
    currentPath = null;

    setEditorText(untitled.text);

    void updateFileName(null);
  } else {
    const file = openFiles.get(key);

    if (!file) {
      return;
    }

    currentPath = key;

    setEditorText(file.text);

    void updateFileName(key);
  }

  refreshFileTabs();
}

function closeFile(key: string) {
  if (!openFiles.has(key)) {
    return;
  }

  const wasActive = (currentPath ?? "") === key;

  openFiles.delete(key);

  if (wasActive) {
    const next = openFiles.keys().next();

    if (!next.done) {
      switchToFile(next.value);
    } else {
      currentPath = null;

      setEditorText(untitled.text);

      void updateFileName(null);
    }
  }

  refreshFileTabs();
}

function openPath(path: string) {
  const key = tabKey(path);
  for (const open of openFiles.keys()) {
    if (tabKey(open) === key) return open;
  }
}

function openModule(module: ModuleFile) {
  // The browser's memory entry represents the existing untitled editor.
  if (environment.kind === "wasm" && module.name === "<memory>") {
    switchToFile("");
    return;
  }
  const existing = openPath(module.name);
  if (existing) {
    switchToFile(existing);
    return;
  }
  if (savingPaths.has(tabKey(module.name))) return;
  openFiles.set(module.name, {
    path: module.name,
    name: fileNameFromPath(module.name),
    text: module.text,
  });

  switchToFile(module.name);
}

function jumpToAlias(spot: ModuleLocation) {
  if (!sourceView || !loadedModules?.includes(spot.file)) return;
  // The first file is the existing editor, even if the CLI used a temporary name.
  if (spot.file !== loadedModules[0]) {
    const existing = openPath(spot.file.name);
    if (existing && openFiles.get(existing)?.text.replace(/\r\n?/g, "\n") !== spot.doc.toString()) {
      setStatus("The open tab has changed. Save it and emit again.", "error");
      return;
    }
    if (savingPaths.has(tabKey(spot.file.name))) {
      setStatus("Save in progress", "working");
      return;
    }
    openModule(spot.file);
  }
  if (!sourceView.state.doc.eq(spot.doc)) {
    setStatus("The text has changed. Emit again.", "error");
    return;
  }
  sourceView.dispatch({
    selection: { anchor: spot.from, head: spot.to },
    scrollIntoView: true,
  });
  sourceView.focus();
}

function renderModules() {
  const container = outputElement();

  container.textContent = "";

  currentOriginLines = [];

  if (!loadedModules) {
    container.textContent =
      "Press Emit to load modules.";
    return;
  }

  const resolveImport = createImportResolver(loadedModules);
  const addAliases = createAliasRows(loadedModules, currentPath ?? untitled.name, jumpToAlias);
  const entryKey = currentPath ? moduleKey(currentPath) : null;

  const graph = document.createElement("div");

  graph.className = "module-graph";

  for (const module of loadedModules) {
    const item = document.createElement("div");

    item.className = "module-entry";

    const isEntry = entryKey
      ? moduleKey(module.name) === entryKey
      : module.id === loadedModules[0].id;

    if (isEntry) {
      item.classList.add("entry");
    }

    const header =
      document.createElement("button");

    header.type = "button";

    header.className = "module-header";

    header.textContent =
      `${module.id}. ${fileNameFromPath(
        module.name,
      )}${isEntry ? " (entry)" : ""}`;

    header.title = module.name;

    header.addEventListener("click", () => {
      openModule(module);
    });

    item.append(header);

    const imports = parseImports(module.text);

    if (imports.length === 0) {
      const empty =
        document.createElement("div");

      empty.className = "module-import empty";

      empty.textContent = "no imports";

      item.append(empty);
    } else {
      for (const entry of imports) {
        const target = resolveImport(module.name, entry.path);

        const row =
          document.createElement("button");

        row.type = "button";

        row.className = "module-import";

        row.classList.toggle(
          "resolved",
          Boolean(target),
        );

        row.textContent =
          `${entry.alias} ← ${entry.path}`;

        row.title = target
          ? target.name
          : "unresolved import";

        if (target) {
          row.addEventListener("click", () => {
            openModule(target);
          });
        }

        item.append(row);
      }
    }

    addAliases(item, module);
    graph.append(item);
  }

  container.append(graph);
}

async function runLoadModules() {
  const button =
    document.querySelector<HTMLButtonElement>(
      "#emit-button",
    );

  if (button) {
    button.disabled = true;
  }

  const request = outputs.begin("modules");
  loadedModules = null;
  showOutput("modules");
  setStatus("Loading modules…", "working");

  try {
    const files = await backend.loadModules(
      sourceText(),
      sourceFilePath(currentPath),
    );

    if (!request.current()) return;
    loadedModules = files;
    if (activeOutput !== "modules") return;

    renderModules();

    setStatus(
      `Loaded ${files.length} module${
        files.length === 1 ? "" : "s"
      }`,
    );
  } catch (error) {
    if (!request.current() || activeOutput !== "modules") return;
    outputElement().textContent = String(error);
    setStatus("Module error", "error");
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

const savingPaths = new Set<string>();

async function openFile() {
  try {
    const picked = await host.openSource();
    if (!picked) return;
    const { path } = picked;
    const existing = openPath(path);
    if (existing) {
      switchToFile(existing);
      setStatus("A tab with this name is already open");
      return;
    }
    if (savingPaths.has(tabKey(path))) {
      setStatus("Save in progress", "working");
      return;
    }
    openFiles.set(path, { ...picked, name: fileNameFromPath(path) });
    switchToFile(path);
    setStatus("Opened");
  } catch {
    setStatus("Open failed", "error");
  }
}

const writing = new WeakSet<OpenFile>();

function currentFile() {
  return currentPath === null ? untitled : openFiles.get(currentPath);
}

// A file may be in the background, closed, or reopened under the same name.
function stillOpen(file: OpenFile): boolean {
  return file.path === "" ? file === untitled : openFiles.get(file.path) === file;
}

async function finishFileChange(file: OpenFile, path: string, message: string) {
  if (!stillOpen(file)) return;
  const selected = currentFile() === file;
  if (file.path !== path) {
    if (openFiles.has(path)) return;
    if (file === untitled) {
      untitled = { path: "", name: "Untitled.ceru", text: initialSource };
    } else {
      openFiles.delete(file.path);
    }
    file.path = path;
    file.name = fileNameFromPath(path);
    openFiles.set(path, file);
    if (selected) setSavedPath(path);
    refreshFileTabs();
  }
  if (selected) await updateFileName(path);
  if (currentFile() === file) setStatus(message);
}

async function saveFile(saveAs = false) {
  const file = currentFile();
  if (!file || writing.has(file)) return;
  const text = sourceText();
  writing.add(file);
  try {
    const destination = !saveAs && file.write
      ? { path: file.path, write: file.write }
      : await host.saveSource(sourceFilePath(file.path || file.name));
    if (!destination || !stillOpen(file)) return;
    const { path, write } = destination;
    const key = tabKey(path);
    const existing = openPath(path);
    if (savingPaths.has(key) || (existing && existing !== file.path)) {
      if (currentFile() === file) setStatus("Destination already open", "error");
      return;
    }
    savingPaths.add(key);
    try {
      await write(text);
    } finally {
      savingPaths.delete(key);
    }
    file.write = write;
    const changed = (currentFile() === file ? sourceText() : file.text) !== text;
    await finishFileChange(file, path,
      changed ? "Saved earlier version. New edits remain." : saveAs ? "Saved As" : "Saved");
  } catch {
    if (currentFile() === file) setStatus("Save failed", "error");
  } finally {
    writing.delete(file);
  }
}

async function runExecution() {
  if (activeGroup !== "execution") {
    setStatus(
      "Execution path is not selected",
      "error",
    );
    return;
  }

  const kind = activeOutput;
  const path = executionPathForOutput(kind);

  if (!path) {
    outputElement().textContent =
      `Invalid execution output: ${activeOutput}`;

    setStatus(
      "Execution path error",
      "error",
    );
    return;
  }

  await runForTab(kind, async () => {
    const result = await backend.execute({
      source: sourceText(),
      sourcePath: sourceFilePath(currentPath),
      path,
      ...heapArgs(),
    });

    return result.output;
  });
}

// Run と Compare の完了先は操作を始めたタブです。
async function runForTab(
  kind: OutputKind,
  request: () => Promise<string>,
) {
  const path = executionPathForOutput(kind);
  const button = document.querySelector<HTMLButtonElement>(
    path ? "#run-button" : "#emit-button",
  );

  if (button?.disabled) {
    return;
  }

  if (button) {
    button.disabled = true;
  }

  const pending = outputs.begin(kind);
  outputNotices.set(kind, {
    state: "working",
    status: path
      ? `Running ${path.toUpperCase()}…`
      : "Comparing x64 targets…",
  });
  showOutput(kind);

  try {
    if (!pending.accept({ [kind]: await request() })) return;
  } catch (error) {
    if (!pending.current()) return;
    outputNotices.set(kind, {
      state: "error",
      status: path ? "Execution error" : "Comparison error",
      detail: error instanceof Error ? error.message : String(error),
    });
  } finally {
    if (button) {
      button.disabled = false;
    }
  }

  if (activeOutput === kind) {
    showOutput(kind);
  }
}

async function emit() {
  const tab = activeOutput;

  if (document.querySelector("#emit-button:disabled")) {
    return;
  }

  if (activeGroup === "compare") {
    await runCompare();
    return;
  }

  if (activeGroup === "modules") {
    await runLoadModules();
    return;
  }

  const button =
    document.querySelector<HTMLButtonElement>(
      "#emit-button",
    );

  if (button) {
    button.disabled = true;
  }

  // Ctrl+Enter may request Emit while a Run tab is visible.
  const pending = outputs.begin("ir");
  if (activeGroup !== "execution") {
    showOutput(tab);
    setStatus("Generating…", "working");
  }

  try {
    const result =
      await backend.observe({
        source: sourceText(),
        target: selectedTarget(),
        annotateOrigins: annotateOrigins(),
        nativeSsa: nativeSsa(),
        sourcePath: sourceFilePath(currentPath),
        ...heapArgs(),
      });

    if (!pending.accept(result)) return;
    if (activeGroup === "pipeline" || activeGroup === "backends") {
      showOutput(activeOutput);
    } else if (activeOutput === tab && !outputNotices.has(tab)) {
      setStatus("Generated");
    }
  } catch (error) {
    if (!pending.current() || activeOutput !== tab) {
      return;
    }
    if (activeGroup === "execution") {
      if (!outputNotices.has(tab)) setStatus("Generation failed", "error");
      return;
    }

    outputElement().textContent =
      String(error);

    setStatus(
      "Cerune error",
      "error",
    );
  } finally {
    if (button) {
      button.disabled = false;
    }
  }
}

async function runCompare() {
  const tab = activeOutput;
  const kind = compareKindForOutput(tab);

  if (!kind) {
    setStatus(
      "Comparison target is not selected",
      "error",
    );
    return;
  }

  await runForTab(tab, () =>
    backend.compare({
      source: sourceText(),
      sourcePath: sourceFilePath(currentPath),
      kind,
      annotateOrigins: annotateOrigins(),
      nativeSsa: nativeSsa(),
      ...heapArgs(),
    }),
  );
}

function outputLabelForKind(
  kind: OutputKind,
): string {
  const button =
    document.querySelector<HTMLButtonElement>(
      `.tab[data-output="${kind}"]`,
    );

  return button?.textContent?.trim() || kind;
}

function selectedSnapshotId(): string {
  const element =
    document.querySelector<HTMLSelectElement>(
      "#snapshot-select",
    );

  return element?.value ?? "";
}

function updateSnapshotActions() {
  const button =
    document.querySelector<HTMLButtonElement>(
      "#snapshot-delete-button",
    );

  if (button) {
    button.disabled =
      selectedSnapshotId() === "";
  }
}

async function refreshSnapshots() {
  const select =
    document.querySelector<HTMLSelectElement>(
      "#snapshot-select",
    );

  if (!select) {
    return;
  }

  let metas: SnapshotMeta[] = [];

  try {
    metas =
      await backend.listSnapshots();
  } catch {
    metas = [];
  }

  const previous = select.value;
  select.innerHTML = "";

  const placeholder =
    document.createElement("option");

  placeholder.value = "";
  placeholder.textContent = "History…";

  select.append(placeholder);

  for (const meta of metas) {
    const option =
      document.createElement("option");

    option.value = meta.id;

    option.textContent =
      `${meta.label} · ${new Date(
        meta.createdAt,
      ).toLocaleTimeString()}`;

    select.append(option);
  }

  if (
    metas.some(
      (meta) => meta.id === previous,
    )
  ) {
    select.value = previous;
  } else if (previous) {
    // Saving may evict the oldest entry while its diff is still displayed.
    showOutput(activeOutput);
  }

  updateSnapshotActions();
}

async function saveSnapshot() {
  const target = selectedTarget();

  const targetElement =
    document.querySelector<HTMLSelectElement>(
      "#target-select",
    );

  const label =
    targetElement?.selectedOptions[0]
      ?.textContent?.trim() || target;

  const snapshotOutputs = outputs.snapshot();

  if (
    Object.keys(snapshotOutputs).length === 0
  ) {
    setStatus(
      "Nothing to snapshot",
      "error",
    );
    return;
  }

  try {
    await backend.saveSnapshot({
      label,
      target,
      source: sourceText(),
      outputs: snapshotOutputs,
    });

    await refreshSnapshots();

    setStatus("Snapshot saved");
  } catch (error) {
    setStatus(
      `Snapshot error: ${String(error)}`,
      "error",
    );
  }
}

async function showSnapshotDiff(id: string) {
  const version = ++viewVersion;
  if (!id) {
    showOutput(activeOutput);
    return;
  }
  const tab = activeOutput;
  const label = outputLabelForKind(tab);
  const right = outputs.read(tab);
  const current = () =>
    version === viewVersion && activeOutput === tab && selectedSnapshotId() === id;

  if (right === undefined) {
    showOutput(tab);
    setStatus(`No current output for ${label}`);
    return;
  }

  try {
    const snapshot = await backend.readSnapshot(id);
    if (!current()) return;
    const left = snapshot.outputs[tab];
    if (left === undefined) {
      showOutput(tab);
      setStatus(`No saved output for ${label}`);
      return;
    }
    const diff = await backend.diff({
      left,
      right,
      leftLabel: `snapshot (${snapshot.label})`,
      rightLabel: "current",
    });
    if (!current()) return;

    inspection.hidden = true;
    currentOriginLines = [];
    outputElement().textContent = `# ${label}\n${diff}`;
    setStatus(`Diffing ${label} against snapshot`);
  } catch (error) {
    if (!current()) return;
    inspection.hidden = true;
    currentOriginLines = [];
    outputElement().textContent = String(error);
    setStatus("Snapshot error", "error");
  }
}

async function deleteSelectedSnapshot() {
  const id = selectedSnapshotId();

  if (!id) {
    return;
  }

  try {
    await backend.deleteSnapshot(id);

    const select =
      document.querySelector<HTMLSelectElement>(
        "#snapshot-select",
      );

    const stillSelected = select?.value === id;
    if (stillSelected) {
      select.value = "";
      showOutput(activeOutput);
    }

    await refreshSnapshots();
    if (stillSelected && !selectedSnapshotId()) setStatus("Snapshot deleted");
  } catch (error) {
    setStatus(
      `Snapshot error: ${String(error)}`,
      "error",
    );
  }
}

function fileNameFromPath(
  path: string,
): string {
  return (
    path.split(/[\\/]/).pop()
    ?? path
  );
}

async function updateFileName(
  path: string | null,
) {
  const element =
    document.querySelector<HTMLButtonElement>(
      "#file-name",
    );

  if (!element) {
    return;
  }

  element.disabled = !canRenameCurrentFile();

  if (!path) {
    element.textContent =
      "Untitled.ceru";

    element.title =
      "Click to rename";

    await host.setTitle("Tint* Workspace");

    return;
  }

  const name =
    fileNameFromPath(path);

  element.textContent = name;
  element.title = path;

  await host.setTitle(`Tint* — ${name}`);
}

// Relative imports can resolve differently after Save As even if the text is identical.
const pathChanged = StateEffect.define<null>();

function setSavedPath(path: string) {
  if (path === currentPath) return;
  currentPath = path;
  refreshSourcePath();
}

function refreshSourcePath() {
  if (sourceView) {
    sourceView.dispatch({ effects: pathChanged.of(null) });
    forceLinting(sourceView);
  }
}

const checkDocument = createDocumentCheck((text, path) => backend.check(text, path));

const ceruneLinter = linter(
  async (view) => {
    const doc = view.state.doc;
    // Bundled sources may use private compiler operations. Check a copy once saved.
    if (currentPath && sourceFilePath(currentPath) === null) {
      setDiagnosticStatus(null);
      return [];
    }
    const diagnostics = await checkDocument(doc, currentPath);
    if (view.state.doc !== doc) return [];
    setDiagnosticStatus(diagnostics?.length ?? null);
    if (!diagnostics) return [];

    return diagnostics.map((diagnostic) => {
      const { from, to } = diagnosticOffsets(diagnostic, doc);

      return {
        from,
        to,
        severity: "error" as const,
        message: diagnostic.message,
      };
    });
  },
  {
    delay: 500,
    needsRefresh: (update) =>
      update.transactions.some((tr) => tr.effects.some((effect) => effect.is(pathChanged))),
  },
);

const wrapCompartment = new Compartment();

function wrapEnabled(): boolean {
  const element =
    document.querySelector<HTMLInputElement>(
      "#wrap-toggle",
    );

  return element?.checked ?? false;
}

function applyWrap() {
  sourceView?.dispatch({
    effects: wrapCompartment.reconfigure(
      wrapEnabled()
        ? EditorView.lineWrapping
        : [],
    ),
  });
}

function updateCursorPosition(
  state: EditorState,
) {
  const element =
    document.querySelector<HTMLElement>(
      "#cursor-position",
    );

  if (!element) {
    return;
  }

  const { line, column } = cursorLocation(state.doc, state.selection.main.head);
  element.textContent = `${line}:${column}`;
}

function goToLine() {
  if (!sourceView) {
    return;
  }

  const current =
    sourceView.state.doc.lineAt(
      sourceView.state.selection.main.head,
    ).number;

  const input = window.prompt(
    "Go to line",
    String(current),
  );

  if (input === null) {
    return;
  }

  const lineNumber = Number.parseInt(
    input.trim(),
    10,
  );

  if (!Number.isFinite(lineNumber)) {
    return;
  }

  const clamped = Math.min(
    Math.max(lineNumber, 1),
    sourceView.state.doc.lines,
  );

  const line =
    sourceView.state.doc.line(clamped);

  sourceView.dispatch({
    selection: { anchor: line.from },
    scrollIntoView: true,
  });

  sourceView.focus();
}

const editorTheme =
  EditorView.theme({
    "&": {
      height: "100%",
      backgroundColor: "#ffffff",
      color: "#253746",
    },

    "&.cm-focused": {
      outline: "none",
    },

    ".cm-scroller": {
      fontFamily:
        '"Cascadia Code", "SFMono-Regular", Consolas, monospace',
      fontSize: "13px",
      lineHeight: "1.7",
      overflow: "auto",
    },

    ".cm-content": {
      padding: "18px",
      caretColor: "#3983ad",
    },

    ".cm-line": {
      padding: "0",
    },

    ".cm-cursor": {
      borderLeftColor: "#3983ad",
    },

    ".cm-selectionBackground": {
      backgroundColor:
        "#dff3ff !important",
    },
  });

let renameAvailable = false;

function canRenameCurrentFile() {
  // A browser file name alone cannot identify a file on the HTTP server.
  if (!renameAvailable || !sourceFilePath(currentPath)) return false;
  const picked = Boolean(currentFile()?.write);
  return environment.kind === "tauri" ? picked : environment.kind === "http" && !picked;
}

async function renameCurrentFile() {
  if (!canRenameCurrentFile() || !currentPath) {
    return;
  }

  const oldName =
    fileNameFromPath(currentPath);

  const input =
    window.prompt(
      "Rename Cerune file",
      oldName,
    );

  if (input === null) {
    return;
  }

  let newName =
    input.trim();

  if (!newName) {
    return;
  }

  if (!newName.endsWith(".ceru")) {
    newName += ".ceru";
  }

  if (newName === oldName) {
    return;
  }

  const file = currentFile();
  if (!file || writing.has(file)) return;
  writing.add(file);
  try {
    const newPath = await backend.renameSource(file.path, newName);
    // A picker grants access to the old path. Ask for the new path on the next save.
    file.write = undefined;
    await finishFileChange(file, newPath, "Renamed");
  } catch {
    if (currentFile() === file) setStatus("Rename error", "error");
  } finally {
    writing.delete(file);
  }
}

const NATIVE_SETTING_REASON =
  "この設定はネイティブツールチェーンが必要なため、このバックエンドでは使えません。" +
  "Desktop 版（Tauri）またはローカル HTTP 版で利用できます。";

const HEAP_SETTING_REASON =
  "ヒープ上限の設定はこのバックエンドでは使えません。" +
  "Desktop 版（Tauri）またはローカル HTTP 版で利用できます。";

function markUnavailable(
  button: HTMLButtonElement,
  unavailable: boolean,
  reason: string,
) {
  button.classList.toggle(
    "unavailable",
    unavailable,
  );

  if (unavailable) {
    button.setAttribute("aria-disabled", "true");
    button.title = reason;
  } else {
    button.removeAttribute("aria-disabled");
    button.removeAttribute("title");
  }
}

function setGroupAvailability(
  group: string,
  available: boolean,
  reason: string,
) {
  document
    .querySelectorAll<HTMLButtonElement>(
      `.group-tab[data-group="${group}"]`,
    )
    .forEach((button) => {
      markUnavailable(
        button,
        !available,
        reason,
      );
    });
}

const originalTitles = new WeakMap<
  Element,
  string | null
>();

function restoreTitle(element: Element) {
  const original =
    originalTitles.get(element) ?? null;

  if (original === null) {
    element.removeAttribute("title");
  } else {
    element.setAttribute("title", original);
  }
}

function setControlDisabled(
  selector: string,
  disabled: boolean,
  reason: string,
) {
  const element =
    document.querySelector<
      HTMLInputElement | HTMLSelectElement
    >(selector);

  if (!element) {
    return;
  }

  const label = element.closest("label");

  // 無効化しても既存の `title`（例: ヒープ上限の説明）を失わないよう、
  // 元の値を覚えておきます。
  if (!originalTitles.has(element)) {
    originalTitles.set(
      element,
      element.getAttribute("title"),
    );
  }

  if (label && !originalTitles.has(label)) {
    originalTitles.set(
      label,
      label.getAttribute("title"),
    );
  }

  element.disabled = disabled;

  if (disabled) {
    element.title = reason;

    if (label) {
      label.title = reason;
    }
  } else {
    restoreTitle(element);

    if (label) {
      restoreTitle(label);
    }
  }
}

function ensureSelectionAvailable(
  capabilities: BackendCapabilities,
) {
  // 選択中のバックエンドが使えない場合は、使えるものへ切り替えます。
  if (
    !backendAvailable(
      activeBackend,
      capabilities,
    )
  ) {
    const available =
      document.querySelector<HTMLButtonElement>(
        ".backend-tab:not(.unavailable)",
      );

    if (available?.dataset.backend) {
      activeBackend = available.dataset.backend;
    }
  }

  const currentTab =
    document.querySelector<HTMLButtonElement>(
      `.tab[data-output="${activeOutput}"]`,
    );

  if (
    currentTab &&
    !currentTab.classList.contains(
      "unavailable",
    )
  ) {
    return;
  }

  // 選択中の出力が使えない場合は、使える出力を持つグループへ移動します。
  const availableGroup = Array.from(
    document.querySelectorAll<HTMLButtonElement>(
      ".group-tab",
    ),
  ).find((button) => {
    const group = button.dataset.group ?? "pipeline";

    if (button.classList.contains("unavailable")) {
      return false;
    }

    return Array.from(
      document.querySelectorAll<HTMLButtonElement>(
        `.tab[data-group="${group}"]`,
      ),
    ).some(
      (tab) =>
        !tab.classList.contains("unavailable"),
    );
  });

  if (availableGroup?.dataset.group) {
    showGroup(availableGroup.dataset.group);

    return;
  }

  setStatus("Unavailable");
}

function applyCapabilities(
  capabilities: BackendCapabilities,
) {
  setGroupAvailability(
    "compare",
    capabilities.compare,
    unavailableReason("compare"),
  );

  setGroupAvailability(
    "modules",
    capabilities.modules,
    unavailableReason("modules"),
  );

  setGroupAvailability(
    "execution",
    capabilities.execute,
    unavailableReason("execution"),
  );

  const emitButton =
    document.querySelector<HTMLButtonElement>(
      "#emit-button",
    );

  if (emitButton) {
    emitButton.disabled =
      !capabilities.observe;
  }

  [
    "#snapshot-button",
    "#snapshot-select",
  ].forEach((selector) => {
    const element =
      document.querySelector<HTMLElement>(
        selector,
      );

    if (element) {
      element.toggleAttribute(
        "disabled",
        !capabilities.snapshots,
      );
    }
  });

  const fileName =
    document.querySelector<HTMLButtonElement>(
      "#file-name",
    );

  if (fileName) {
    renameAvailable = capabilities.rename;
    fileName.disabled = !canRenameCurrentFile();
  }

  document
    .querySelectorAll<HTMLButtonElement>(
      '.tab[data-output]',
    )
    .forEach((button) => {
      const kind = button.dataset
        .output as OutputKind;

      markUnavailable(
        button,
        !outputAvailable(kind, capabilities),
        unavailableReason(
          groupForOutput(kind),
        ),
      );
    });

  document
    .querySelectorAll<HTMLButtonElement>(
      ".backend-tab",
    )
    .forEach((button) => {
      markUnavailable(
        button,
        !backendAvailable(
          button.dataset.backend ?? "",
          capabilities,
        ),
        unavailableReason("backends"),
      );
    });

  // ネイティブツールチェーン依存の設定。
  const native = capabilities.native !== false;

  [
    "#target-select",
    "#origins-toggle",
    "#native-ssa-toggle",
  ].forEach((selector) => {
    setControlDisabled(
      selector,
      !native,
      NATIVE_SETTING_REASON,
    );
  });

  // ヒープ上限の設定。
  const heapLimits =
    capabilities.heapLimits !== false;

  [
    "#string-heap-limit",
    "#array-heap-limit",
  ].forEach((selector) => {
    setControlDisabled(
      selector,
      !heapLimits,
      HEAP_SETTING_REASON,
    );
  });

  ensureSelectionAvailable(capabilities);
}

const ALL_DISABLED: BackendCapabilities = {
  check: false,
  observe: false,
  execute: false,
  compare: false,
  modules: false,
  snapshots: false,
  rename: false,
};

function showWasmError(error: unknown) {
  inspection.hidden = true;
  setStatus("WASM init error", "error");

  outputElement().textContent =
    "WASM 版 Cerune の読み込みに失敗しました。\n" +
    `${String(error)}\n\n` +
    "ローカルでは `npm run build:wasm` で生成できます。";
}

async function initCapabilities() {
  try {
    applyCapabilities(
      await backend.capabilities(),
    );
  } catch (error) {
    // WASM 版で初期化に失敗した場合は、未対応機能を有効に見せないよう
    // すべて無効化し、原因を表示します。
    if (environment.kind === "wasm") {
      applyCapabilities(ALL_DISABLED);
      showWasmError(error);
      return;
    }

    // その他の環境では、機能フラグを取得できない場合に
    // 既定（すべて有効）を維持します。
  }
}

window.addEventListener(
  "DOMContentLoaded",
  () => {
    const editorParent =
      document.querySelector<HTMLElement>(
        "#source-editor",
      );

    if (!editorParent) {
      throw new Error(
        "source editor container not found",
      );
    }

    sourceView = new EditorView({
      doc: initialSource,
      parent: editorParent,

      extensions: [
        minimalSetup,
        ceruneLanguage,
        ceruneHighlighting,
        ceruneLinter,
        lintGutter(),
        wrapCompartment.of([]),
        EditorView.updateListener.of(
          (update) => {
            if (update.docChanged ||
                update.transactions.some((tr) => tr.effects.some((effect) => effect.is(pathChanged)))) {
              resetOutputs();
            }
            if (
              update.selectionSet ||
              update.docChanged
            ) {
              updateCursorPosition(
                update.state,
              );

              updateOriginHighlight();
            }
          },
        ),
        editorTheme,
      ]
    });

    updateCursorPosition(sourceView.state);

    window.addEventListener(
      "keydown",
      (event) => {
        const modifier =
          event.ctrlKey ||
          event.metaKey;

        if (!modifier) {
          return;
        }

        if (event.key === "Enter") {
          event.preventDefault();
          event.stopPropagation();

          void emit();
          return;
        }

        if (
          event.key.toLowerCase() === "o"
        ) {
          event.preventDefault();
          event.stopPropagation();

          void openFile();
          return;
        }

        if (
          event.key.toLowerCase() === "g"
        ) {
          event.preventDefault();
          event.stopPropagation();

          goToLine();
          return;
        }

        if (
          event.key.toLowerCase() === "s"
        ) {
          event.preventDefault();
          event.stopPropagation();

          if (event.shiftKey) {
            void saveFile(true);
          } else {
            void saveFile();
          }
        }
      },
      true,
    );

    document
      .querySelector("#open-button")
      ?.addEventListener(
        "click",
        () => {
          void openFile();
        },
      );

    document
      .querySelector("#save-button")
      ?.addEventListener(
        "click",
        () => {
          void saveFile();
        },
      );

    document
      .querySelector("#emit-button")
      ?.addEventListener(
        "click",
        () => {
          void emit();
        },
      );

    document
      .querySelector("#run-button")
      ?.addEventListener(
        "click",
        () => {
          void runExecution();
        },
      );

    document
      .querySelector("#snapshot-button")
      ?.addEventListener(
        "click",
        () => {
          void saveSnapshot();
        },
      );

    document
      .querySelector("#wrap-toggle")
      ?.addEventListener(
        "change",
        () => {
          applyWrap();
        },
      );

    escapes.addEventListener("change", () => {
      if (inspection.hidden) return;
      const text = outputs.read(activeOutput);
      if (text !== undefined) displayExecution(text);
    });

    outputElement().addEventListener(
      "click",
      (event) => {
        const target = (
          event.target as HTMLElement
        )?.closest(
          ".output-line.origin",
        ) as HTMLElement | null;

        if (target) {
          jumpToOrigin(target);
        }
      },
    );

    document
      .querySelector("#snapshot-select")
      ?.addEventListener(
        "change",
        (event) => {
          updateSnapshotActions();

          const value = (
            event.target as HTMLSelectElement
          ).value;

          void showSnapshotDiff(value);
        },
      );

    document
      .querySelector(
        "#snapshot-delete-button",
      )
      ?.addEventListener(
        "click",
        () => {
          void deleteSelectedSnapshot();
        },
      );

    document
      .querySelectorAll<HTMLButtonElement>(
        ".tab",
      )
      .forEach((button) => {
        button.addEventListener(
          "click",
          () => {
            const kind = button.dataset
              .output as OutputKind;

            if (
              button.classList.contains(
                "unavailable",
              )
            ) {
              showUnavailableNotice(kind);
              return;
            }

            showOutput(kind);
          },
        );
      });
      document
        .querySelectorAll<HTMLButtonElement>(
          ".group-tab",
        )
        .forEach((button) => {
          button.addEventListener(
            "click",
            () => {
              const group =
                button.dataset.group ??
                "pipeline";

              if (
                button.classList.contains(
                  "unavailable",
                )
              ) {
                showNotice(
                  button.textContent?.trim() ??
                    group,
                  group as OutputGroup,
                );
                return;
              }

              showGroup(group);
            },
          );
        });
      document
      .querySelectorAll<HTMLButtonElement>(
        ".backend-tab",
      )
      .forEach((button) => {
        button.addEventListener(
          "click",
          () => {
            if (
              button.classList.contains(
                "unavailable",
              )
            ) {
              showNotice(
                button.textContent?.trim() ??
                  "backend",
                "backends",
              );
              return;
            }

            showBackend(
              button.dataset.backend ?? "c",
            );
          },
        );
      });

showGroup("pipeline");

    document
      .querySelector("#file-name")
      ?.addEventListener(
        "click",
        () => {
          void renameCurrentFile();
        },
      );

    applySettings(readSettings());

    bindSettingsPersistence();

    void initCapabilities();

    void refreshSnapshots();

    refreshFileTabs();
  },
);
