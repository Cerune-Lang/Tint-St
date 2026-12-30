import test from "node:test";
import assert from "node:assert/strict";

import {
  createImportResolver,
  directoryOf,
  moduleKey,
  normalizePath,
  sourceFilePath,
  tabKey,
  parseImports,
} from "../src/imports";

test("desktop dialog paths match canonical module paths and preserve Unix case", () => {
  assert.equal(tabKey("\\\\?\\C:\\demo\\lib.ceru"), tabKey("C:/demo/lib.ceru"));
  assert.equal(tabKey("\\\\?\\UNC\\server\\share\\a.ceru"), tabKey("\\\\server\\share\\a.ceru"));
  assert.notEqual(tabKey("/tmp/A.ceru"), tabKey("/tmp/a.ceru"));
  assert.notEqual(tabKey("A.ceru"), tabKey("a.ceru"));
});

test("normalizes windows extended paths", () => {
  assert.equal(
    normalizePath("\\\\?\\C:\\Work\\Main.Ceru"),
    "c:/work/main.ceru",
  );
});

test("normalizes separators and case", () => {
  assert.equal(
    normalizePath("C:\\Work\\values.ceru"),
    "c:/work/values.ceru",
  );

  assert.equal(
    normalizePath("a/b.ceru"),
    "a/b.ceru",
  );
});

test("finds the directory of a path", () => {
  assert.equal(
    directoryOf("c:/work/main.ceru"),
    "c:/work",
  );

  assert.equal(
    directoryOf("c:\\work\\main.ceru"),
    "c:\\work",
  );

  assert.equal(directoryOf("main.ceru"), "");
});

test("standard imports follow exact bundle names from files and other modules", () => {
  const packet = {
    id: 1,
    name: "C:\\demo\\packet_log.ceru",
    text: 'import "std:num::format" as fmt; import "std:option" as opt;',
  };
  const format = { id: 2, name: "std:num::format", text: 'import "std:option" as opt;' };
  const option = { id: 3, name: "std:option", text: "" };
  const resolve = createImportResolver([packet, format, option]);

  assert.deepEqual(
    parseImports(packet.text).map(entry => resolve(packet.name, entry.path)),
    [format, option],
  );
  assert.equal(resolve(format.name, parseImports(format.text)[0].path), option);
  assert.equal(resolve(packet.name, "std:num::Format"), undefined);
});

test("a missing standard import cannot select a file with a similar name", () => {
  const resolve = createImportResolver([
    { id: 1, name: "/app/std:missing", text: "" },
    { id: 2, name: "STD:missing", text: "" },
    { id: 3, name: "/helper.ceru", text: "" },
  ]);

  assert.equal(resolve("/app/main.ceru", "std:missing"), undefined);
  assert.equal(resolve("std:num::format", "std:missing"), undefined);
  assert.equal(resolve("std:num::format", "helper.ceru"), undefined);
});

test("relative imports still use the importing file's directory", () => {
  const top = { id: 1, name: "C:/app/values.ceru", text: "" };
  const nested = { id: 2, name: "C:/app/lib/values.ceru", text: "" };
  const resolve = createImportResolver([top, nested]);

  assert.equal(resolve("\\\\?\\C:\\App\\main.ceru", "values.ceru"), top);
  assert.equal(resolve("C:\\App\\lib\\helper.ceru", "values.ceru"), nested);
  assert.equal(resolve("C:/app/main.ceru", "lib/values.ceru"), nested);
  assert.equal(resolve("C:/app/main.ceru", "missing.ceru"), undefined);
});

test("relative paths preserve Unix case and follow dot components in the bundle", () => {
  const upper = { id: 1, name: "/app/Items.ceru", text: "" };
  const lower = { id: 2, name: "/app/items.ceru", text: "" };
  const resolve = createImportResolver([upper, lower]);
  assert.equal(resolve("/app/lib/use.ceru", "../Items.ceru"), upper);
  assert.equal(resolve("/app/main.ceru", "./items.ceru"), lower);
  assert.equal(resolve("/app/main.ceru", "./ITEMS.ceru"), undefined);
});

test("a virtual tab has a name but no source file path", () => {
  assert.equal(sourceFilePath("std:collections::transform"), null);
  assert.equal(sourceFilePath(null), null);
  assert.equal(sourceFilePath("/app/values.ceru"), "/app/values.ceru");
  assert.notEqual(moduleKey("std:option"), moduleKey("STD:option"));
  assert.notEqual(tabKey("std:option"), tabKey("std:Option"));
});

test("parses import statements", () => {
  const text = [
    'import "values.ceru" as values;',
    "integer: i64 = values.one;",
    'import "nested/deep.ceru" as deep;',
  ].join("\n");

  assert.deepEqual(parseImports(text), [
    { path: "values.ceru", alias: "values" },
    { path: "nested/deep.ceru", alias: "deep" },
  ]);
});

test("ignores imports without an alias", () => {
  assert.deepEqual(
    parseImports('import "values.ceru";'),
    [],
  );
});

test("parsing is stateless across calls", () => {
  const text = 'import "a.ceru" as a;';

  assert.deepEqual(parseImports(text), parseImports(text));
});
