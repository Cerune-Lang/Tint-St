# Using Tint*

[日本語](usage.ja.md) · [README](../../README.en.md)

## Start

[Browser](https://tint.hokutaka.dev/) runs Cerune through WebAssembly. The desktop development build requires Cerune CLI and starts with `npm run tauri dev`.

[Setup](../development.en.md)

## Workspace

| Item | Action |
| --- | --- |
| Emit | Generate Cerune outputs without executing the source |
| Pipeline | Sources, IR, MIR, SSA, SSA Map, SSA→MIR, Manifest |
| Backends | C, LLVM, QBE, WAT, native LIR / ASM / Object, VM bytecode |
| Execution | Explicitly run one of IR / MIR / SSA / VM |
| Compare | Compare Windows x64 and Linux x86-64 output |
| Modules | Open imported files and standard modules |
| Snapshot / History | Save outputs and compare them against current results |

When you edit a program, Tint* underlines the first character Cerune points to. In `print("青🌙");print(missing);` placing the cursor just before the underlined `m` displays `1:19`. Columns start at 1 and count Unicode scalars. The 🌙 occupies one column, while a base letter followed by a combining mark occupies two.

Save writes the text from the moment you pressed the key. You can keep typing or switch tabs during the write. Save again to include later edits. Opening a file that already has a tab selects that tab and keeps its edits.

| Where you work | Saving and relative imports |
| --- | --- |
| Desktop | Choose a file in Open or Save. The next save after a rename asks you to confirm the new path. Relative imports start in the source folder. |
| Browser | The picker supplies a file name. Close a same-named tab before opening a file from another folder. Use Save As to choose another destination. Browsers without a writable picker download a copy. |
| Browser with local HTTP | For a file chosen in the browser, the server resolves relative imports from its working directory. The browser file name alone cannot identify a server file for renaming. |

Tint* checks the document again after its first save, Save As or a rename. When you open an imported module from Modules, choose its destination on the first save.

## Read a standard module

In the browser, desktop or local HTTP version, enter this example, select **Modules** and click **Emit**.

```cerune
import "std:num::format" as fmt;
print(fmt::decimal_u64(7u64));
```

Select `fmt ← std:num::format` to open the source that Cerune returned. The list also shows imports inside standard modules. Each row links to the source whose name matches exactly, including case.

In the browser, select `<memory>` to return to the code in an untitled tab. If you opened a file, select its file name instead.

Use **Save** to keep a copy of your edits. Tint* starts checking that file after you save it.

## Select parcels over 500 g

`Grams` is an alias for `i64` that tells us the weights are in grams. The `filter` function passes each weight to `heavy`. Whenever `heavy` returns `true`, `filter` appends that weight to the result, preserving the original order. For desktop and local HTTP, use a Cerune CLI that supports type aliases and `filter`.

```cerune
import "std:collections::transform" as transform;

type Grams = i64;

fn heavy(weight: Grams) -> bool:
    return weight > 500;

weights: = [500, 620, 480, 550];
selected: [Grams] = transform::filter(borrow weights, fn heavy);
if (array_len(selected) > 0):
    print(selected);
else:
    print("none");
```

1. In **Modules**, click **Emit**. In `type Grams → i64`, select `Grams` to highlight its declaration on line 3. Select `i64` to highlight the original type.
2. Expand **2 uses**. If you pasted the example starting on line 1, `5:18` selects the type of the parameter `weight` and `9:12` selects the element type of `selected`. Lines and columns start at 1.
3. Open `transform ← std:collections::transform`. Inside `filter`, the expression `invoke(matches, items[index])` calls `heavy`.
4. Return to the original tab, select **IR** and click **Emit**. Look for the `heavy` function. Its `weight` parameter has type `i64`.
5. Select **VM** under **Execution** and click **Run**. You should see `[620, 550]`. Change `weight > 500` to `weight > 700` and run again. With zero matches, the `else` branch prints `none`.

Tint* reads alias locations from the source record supplied by Cerune. Older compilers that omit this information still show files and imports. After moving to another file, click **Emit** to list its modules. If the destination tab has edits, review and save them, then click **Emit** again in the original tab.

## Where does the moon emoji start?

Paste [scalar_positions.ceru](https://github.com/Cerune-Lang/Cerune/blob/2e00aa1836cba738333ec38d936367afd253a0c3/examples/scalar_positions.ceru) into the editor and run it. In `港のCafe\u{301}🌙` the moon starts at byte offset 12 and ends just before offset 16, counting from zero. Open `s ← std:string::scalars` to see how `fold` uses the end of one scalar as the start of the next.

Add this line at the end.

```cerune
print(s::next(label, 13));
```

Offset 13 falls inside the four bytes of the moon. The output now ends in `Inside{}`. Change 13 to 16 to get `End{}` at the end of the string.

## Search only the parcels still on the tray

The tray has three slots. You took out the last parcel and changed the count to two. What happens if the search includes the 620 g weight still recorded in that slot?

```cerune
import "std:collections::search" as items;

type Tray { grams: [i64; 3], count: i64 }
fn heavy(weight: i64) -> bool {
    return weight > 500;
}

tray: Tray = Tray { grams: [320, 460, 620], count: 2 };
print(items::position_if(borrow tray.grams[0 .. tray.count], fn heavy));
print(items::position_if(borrow tray.grams, fn heavy));
```

Choose **Run**. The first search checks 320 g and 460 g and prints `None{}`. Searching all three slots gives `Some{value: 2}`. Change the count back to `count: 3` and compare the two lines.

Find `array.borrow-fixed` in **IR** to see where the function borrows the `grams` field of `tray`. Try this with the compiler bundled in the web edition or a v0.14.0 development build of Cerune.

## Check line endings and empty output

Select **VM** under **Execution** and use **Run** to try each example separately. After a successful run, Tint* shows the UTF-8 byte count of the returned text. Toggle **Escapes** to switch between plain text and a single-line JSON string without running the program again.

| Code | Escapes view | Bytes |
| --- | --- | ---: |
| `print("青\r\n\0");` | `"青\r\n\u0000\n"` | 7 |
| `print("");` | `"\n"` | 1 |
| `n: i64 = 0;` | `""` | 0 |

The character `青` takes three bytes. CR (`\r`), LF (`\n`) and NUL (`\u0000`) take one byte each. `print` adds a final LF.

**Snapshot** saves the original text in either view. Failed runs and **History** diffs keep their usual formatting when you toggle **Escapes**.

## When a run stops early

On desktop and local HTTP, the selected execution tab shows output up to the stop (`[stdout]`), diagnostics (`[stderr]`), then exit status. Tint* omits empty streams and preserves the order within each stream.

Run and Compare keep their progress and results on the tab where you started them, even if you switch tabs. Failures stay in their tabs. Snapshots include successful runs even when the program prints nothing.

Editing the source or changing its path clears the results. Late replies from the previous source are discarded. Changing a heap limit clears execution, generated code and comparisons. Changing the target clears generated code. Word wrap keeps the current results.

History compares the selected tab. `No saved output` means that a previous snapshot has no entry for that tab. `No current output` means you need to run, emit or compare again.

## Shortcuts

| Key | Action |
| --- | --- |
| `Ctrl+Enter` | Emit |
| `Ctrl+O` | Open |
| `Ctrl+S` | Save |
| `Ctrl+Shift+S` | Save as |
| `Ctrl+G` | Go to line |

## Native output

- **Target:** `x86_64-pc-windows-msvc` or `x86_64-unknown-linux-gnu`
- **Origins:** Navigate between NodeIds/UTF-8 byte offsets and Cerune source
- **Native SSA:** Generate native LIR / ASM / objects through SSA
- **Object:** Inspect COFF / ELF sections, symbols, origin symbols, and relocations
- **str heap / arr heap:** Set Cerune heap limits

Clang is needed for C ASM and LLVM ASM; QBE is needed for QBE ASM.

## Browser limitations

In the browser, use **Sources**, **Modules**, **IR**, **Bytecode** and **WAT** to explore the editor text and the bundled `std:` modules. Run the program through IR, MIR or VM. If execution stops with an error, you can see the output so far and where the error occurred.

For relative imports such as `import "./lib.ceru" as lib;`, use the desktop or local HTTP version. Both also provide SSA, native output, Compare and Snapshot.

Use [local HTTP mode](../development.en.md#local-http-mode) with Cerune CLI for native features.
