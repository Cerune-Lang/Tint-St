import { Text } from "@codemirror/state";
import { cursorLocation } from "./diagnostics";
import { buildByteToChar, charRangeForBytes } from "./origins";
import type { ModuleFile, SourceSpan } from "./types";

function indexSource(source: string) {
  // Spans refer to the original bytes. CodeMirror stores each line break as one unit.
  const offsets = buildByteToChar(source);
  if (source.includes("\r\n")) {
    let skipped = 0;
    for (let i = 0; i < offsets.length; i++) {
      const raw = offsets[i];
      if (source[raw] === "\n" && source[raw - 1] === "\r") skipped++;
      offsets[i] -= skipped;
    }
  }
  return { offsets, doc: Text.of(source.split(/\r\n?|\n/)) };
}

export interface ModuleLocation {
  file: ModuleFile;
  doc: Text;
  from: number;
  to: number;
  line: number;
  column: number;
}

export function createModuleLocations(files: readonly ModuleFile[]) {
  const byId = new Map(files.map(file => [file.id, file]));
  const indices = new Map<number, ReturnType<typeof indexSource>>();
  return (span: SourceSpan): ModuleLocation | undefined => {
    const file = byId.get(span?.file);
    if (!file) return;
    let index = indices.get(file.id);
    if (!index) {
      index = indexSource(file.text);
      indices.set(file.id, index);
    }
    const { offsets, doc } = index;
    // Reject spans outside the source and positions inside UTF-8 characters.
    const valid = (n: number) => Number.isSafeInteger(n) && n >= 0 &&
      n < offsets.length && (n === 0 || offsets[n - 1] !== offsets[n]);
    if (!valid(span.start) || !valid(span.end) || span.start >= span.end) return;
    const { from, to } = charRangeForBytes(offsets, span.start, span.end);
    return { file, doc, from, to, ...cursorLocation(doc, from) };
  };
}

export function createAliasRows(
  files: ModuleFile[],
  entryName: string,
  jump: (location: ModuleLocation) => void,
) {
  const locate = createModuleLocations(files);

  function link(spot: ModuleLocation, label?: string) {
    const button = document.createElement("button");
    button.type = "button";
    const path = spot.file === files[0] ? entryName : spot.file.name;
    const name = path.split(/[\\/]/).pop();
    button.textContent = label ?? `${spot.file.id}. ${name} · ${spot.line}:${spot.column}`;
    button.title = `${path}:${spot.line}:${spot.column}`;
    button.addEventListener("click", () => jump(spot));
    return button;
  }

  return (card: HTMLElement, file: ModuleFile) => {
    if (!Array.isArray(file.typeAliases)) return;
    for (const alias of file.typeAliases) {
      const name = locate(alias?.definition);
      const target = locate(alias?.target);
      if (name?.file !== file || target?.file !== file || !Array.isArray(alias.uses) ||
          name.doc.sliceString(name.from, name.to) !== alias.name) continue;

      const row = document.createElement("div");
      row.className = "module-alias";
      row.append(
        alias.public ? "pub type " : "type ",
        link(name, alias.name), " → ",
        link(target, target.doc.sliceString(target.from, target.to)),
      );
      card.append(row);
      if (!alias.uses.length) continue;

      const details = document.createElement("details");
      const summary = document.createElement("summary");
      summary.textContent = alias.uses.length === 1 ? "1 use" : `${alias.uses.length} uses`;
      summary.setAttribute("aria-label", `${alias.name} · ${summary.textContent}`);
      details.append(summary);
      row.append(details);

      // Create links on demand, even for a type used hundreds of times.
      let next = 0;
      const more = document.createElement("button");
      more.type = "button";
      more.textContent = "Show more";
      const appendUses = () => {
        const stop = Math.min(next + 25, alias.uses.length);
        for (; next < stop; next++) {
          const use = locate(alias.uses[next]);
          if (use) details.insertBefore(link(use), more);
        }
        if (next === alias.uses.length) more.remove();
      };
      details.append(more);
      more.addEventListener("click", appendUses);
      details.addEventListener("toggle", () => {
        if (details.open && !next) appendUses();
      });
    }
  };
}
