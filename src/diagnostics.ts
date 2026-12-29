import type { Text } from "@codemirror/state";
import type { Diagnostic } from "./types";

export interface DiagnosticRange {
  from: number;
  to: number;
}

/** Cerune counts Unicode scalars from 1. CodeMirror offsets count UTF-16 units. */
export function diagnosticOffsets(
  diagnostic: Pick<Diagnostic, "line" | "column">,
  doc: Text,
): DiagnosticRange {
  const line = doc.line(Math.min(Math.max(diagnostic.line, 1), doc.lines));
  let column = 1;
  let from = line.from;

  for (const scalar of line.text) {
    if (column >= diagnostic.column) {
      return { from, to: from + scalar.length };
    }
    from += scalar.length;
    column += 1;
  }

  return { from: line.to, to: line.to };
}

/** Convert the editor's UTF-16 cursor offset back to Cerune's source position. */
export function cursorLocation(doc: Text, head: number) {
  const line = doc.lineAt(head);
  let column = 1;
  let offset = line.from;
  for (const scalar of line.text) {
    offset += scalar.length;
    if (offset > head) break;
    column += 1;
  }
  return { line: line.number, column };
}

// CodeMirror ignores results for edited text, but saving under another name
// keeps the same Text. Let an older request follow the latest check for that text.
export function createDocumentCheck(
  check: (text: string, path: string | null) => Promise<Diagnostic[]>,
) {
  const latest = new WeakMap<Text, Promise<Diagnostic[] | null>>();

  return async (doc: Text, path: string | null) => {
    let request = check(doc.toString(), path).catch(() => null);
    latest.set(doc, request);
    for (;;) {
      const result = await request;
      const current = latest.get(doc);
      if (!current || current === request) return result;
      request = current;
    }
  };
}
