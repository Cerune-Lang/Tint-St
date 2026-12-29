import test from "node:test";
import assert from "node:assert/strict";

import { Text } from "@codemirror/state";
import { createDocumentCheck, cursorLocation, diagnosticOffsets } from "../src/diagnostics";

const sample = Text.of(["0123456789", "abcde", "xyz"]);

test("maps the first line first column", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 1, column: 1 },
      sample,
    ),
    { from: 0, to: 1 },
  );
});

test("maps a column in the middle of a line", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 1, column: 4 },
      sample,
    ),
    { from: 3, to: 4 },
  );
});

test("counts newlines for later lines", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 2, column: 1 },
      sample,
    ),
    { from: 11, to: 12 },
  );

  assert.deepEqual(
    diagnosticOffsets(
      { line: 3, column: 2 },
      sample,
    ),
    { from: 18, to: 19 },
  );
});

test("clamps the line number into range", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 99, column: 1 },
      sample,
    ),
    { from: 17, to: 18 },
  );

  assert.deepEqual(
    diagnosticOffsets(
      { line: 0, column: 1 },
      sample,
    ),
    { from: 0, to: 1 },
  );
});

test("clamps the column to the end of the line", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 1, column: 100 },
      sample,
    ),
    { from: 10, to: 10 },
  );

  assert.deepEqual(
    diagnosticOffsets(
      { line: 1, column: 0 },
      sample,
    ),
    { from: 0, to: 1 },
  );
});

test("handles an empty document", () => {
  assert.deepEqual(
    diagnosticOffsets(
      { line: 1, column: 1 },
      Text.empty,
    ),
    { from: 0, to: 0 },
  );
});

test("matches the code mirror positions for a two line doc", () => {
  const doc = Text.of(["abc", "def"]);

  assert.deepEqual(
    diagnosticOffsets(
      { line: 2, column: 1 },
      doc,
    ),
    { from: 4, to: 5 },
  );
});

test("a diagnostic after a non-BMP character points to the identifier", () => {
  const doc = Text.of(['print("青🌙");print(missing);']);
  const range = diagnosticOffsets({ line: 1, column: 19 }, doc);
  assert.deepEqual(range, { from: 19, to: 20 });
  assert.equal(doc.sliceString(range.from, range.to), "m");
  assert.deepEqual(cursorLocation(doc, range.from), { line: 1, column: 19 });
});

test("cursor and diagnostic columns agree at each scalar and line end", () => {
  const doc = Text.of(["🌙🌙", "", "\t青e\u0301🌙x"]);
  for (let line = 1; line <= doc.lines; line++) {
    const text = doc.line(line);
    let head = text.from;
    let column = 1;
    for (const char of [...text.text, ""]) {
      const position = cursorLocation(doc, head);
      assert.deepEqual(position, { line, column });
      assert.equal(diagnosticOffsets(position, doc).from, head);
      head += char.length;
      column++;
    }
  }
});

test("covers the complete surrogate pair and stops at the line end", () => {
  const doc = Text.of(["🌙", "", "next"]);
  assert.deepEqual(diagnosticOffsets({ line: 1, column: 1 }, doc), { from: 0, to: 2 });
  assert.deepEqual(diagnosticOffsets({ line: 1, column: 2 }, doc), { from: 2, to: 2 });
  assert.deepEqual(diagnosticOffsets({ line: 2, column: 1 }, doc), { from: 3, to: 3 });
});

test("column counts a tab and a combining mark as one scalar each", () => {
  const doc = Text.of(["A", "\t😀e\u0301X"]);
  const range = diagnosticOffsets({ line: 2, column: 5 }, doc);
  assert.deepEqual(range, { from: 7, to: 8 });
  assert.equal(doc.sliceString(range.from, range.to), "X");
});

test("saving the same text under a new name supersedes a slow check", async () => {
  const doc = Text.of(["print(x);"]);
  const error = { line: 1, column: 7, message: "unknown x", severity: "error" };
  let finish!: () => void;
  const slow = new Promise<never[]>((resolve) => { finish = () => resolve([]); });
  const run = createDocumentCheck(async (_, path) =>
    path === "new.ceru" ? [error] : slow,
  );

  const pending = run(doc, null);
  assert.deepEqual(await run(doc, "new.ceru"), [error]);
  finish();
  assert.deepEqual(await pending, [error]);
});

test("a late error does not erase the result after a rename", async () => {
  const doc = Text.of(["print(1);"]);
  const run = createDocumentCheck(async (_, path) => {
    if (path === "old.ceru") throw new Error("moved");
    return [];
  });
  const old = run(doc, "old.ceru");
  const saved = run(doc, "new.ceru");
  assert.deepEqual(await Promise.all([old, saved]), [[], []]);
  assert.equal(await run(Text.empty, "old.ceru"), null);
});
