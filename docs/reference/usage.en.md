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
| Modules | Browse imported Cerune files |
| Snapshot / History | Save outputs and compare them against current results |

When you edit a program, Tint* underlines the first character Cerune points to. In `print("青🌙");print(missing);` placing the cursor just before the underlined `m` displays `1:19`. Columns start at 1 and count Unicode scalars. The 🌙 occupies one column, while a base letter followed by a combining mark occupies two.

Save writes the text from the moment you pressed the key. You can keep typing or switch tabs during the write. Save again to include later edits. Opening a file that already has a tab selects that tab and keeps its edits.

| Where you work | Saving and relative imports |
| --- | --- |
| Desktop | Choose a file in Open or Save. The next save after a rename asks you to confirm the new path. Relative imports start in the source folder. |
| Browser | The picker supplies a file name. Close a same-named tab before opening a file from another folder. Use Save As to choose another destination. Browsers without a writable picker download a copy. |
| Browser with local HTTP | For a file chosen in the browser, the server resolves relative imports from its working directory. The browser file name alone cannot identify a server file for renaming. |

Tint* checks the document again after its first save, Save As or a rename. When you open an imported module from Modules, choose its destination on the first save.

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

WASM offers Sources, IR, bytecode and WAT output, plus IR / MIR / VM execution. Native output, SSA, target comparison, modules, and snapshots are unavailable.

Use [local HTTP mode](../development.en.md#local-http-mode) with Cerune CLI for native features.
