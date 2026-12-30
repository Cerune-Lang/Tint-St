import type { ModuleFile } from "./types";

export function normalizePath(path: string): string {
  return path
    .replace(/^\\\\\?\\/, "")
    .replace(/\\/g, "/")
    .toLowerCase();
}

// Cerune canonicalizes imported files. Desktop pickers return ordinary Windows paths.
export function tabKey(path: string): string {
  if (!/^(?:[a-z]:[\\/]|\\\\)/i.test(path)) return path;
  return normalizePath(path.replace(/^\\\\\?\\UNC\\/i, "\\\\"));
}

export function directoryOf(path: string): string {
  const index = Math.max(
    path.lastIndexOf("/"),
    path.lastIndexOf("\\"),
  );

  return index >= 0
    ? path.slice(0, index)
    : "";
}

// The compiler supplies standard module text in the source bundle.
export function sourceFilePath(name: string | null): string | null {
  return name?.startsWith("std:") ? null : name;
}

export function moduleKey(name: string): string {
  return name.startsWith("std:") ? name : `file:${tabKey(name)}`;
}

export function createImportResolver(modules: readonly ModuleFile[]) {
  const byName = new Map(modules.map(file => [moduleKey(file.name), file]));

  return (importer: string, path: string) => {
    if (path.startsWith("std:")) return byName.get(path);
    if (importer.startsWith("std:")) return undefined;

    const source = tabKey(importer);
    const parts = source.includes("/") ? directoryOf(source).split("/") : [];
    for (const segment of path.split("/")) {
      if (segment === "." || segment === "") continue;
      if (segment === "..") {
        if (parts.length === 1 && (parts[0] === "" || /^[a-z]:$/.test(parts[0]))) continue;
        if (parts.length && parts[parts.length - 1] !== "..") parts.pop();
        else parts.push(segment);
      } else {
        parts.push(segment);
      }
    }
    return byName.get(moduleKey(parts.join("/")));
  };
}

export interface ParsedImport {
  path: string;
  alias: string;
}

export function parseImports(
  text: string,
): ParsedImport[] {
  const imports: ParsedImport[] = [];

  const pattern =
    /import\s+"([^"]+)"\s+as\s+([A-Za-z_][A-Za-z0-9_]*)\s*;/g;

  let match: RegExpExecArray | null;

  while ((match = pattern.exec(text)) !== null) {
    imports.push({
      path: match[1],
      alias: match[2],
    });
  }

  return imports;
}
