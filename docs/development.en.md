# Developing Tint*

[日本語](development.ja.md) · [README](../README.en.md)

## Prerequisites

- Node.js / npm, Rust / Cargo
- [Tauri v2 prerequisites](https://v2.tauri.app/start/prerequisites/) for desktop
- [Cerune CLI](https://github.com/Cerune-Lang/Cerune) for desktop / local HTTP

Install Cerune CLI from source:

```sh
git clone https://github.com/Cerune-Lang/Cerune.git
cd Cerune
cargo install --path .
cerune --version
```

After updating Cerune, run `cargo install --path . --force` to reinstall its CLI.

## Desktop

```sh
git clone https://github.com/Cerune-Lang/Tint-St.git
cd Tint-St
npm ci
npm run tauri dev
```

Build with `npm run tauri build`.

## Tests

```sh
npm test
cargo check
cargo test
```

`cargo test -p tint-core --test cerune_cli_integration` uses Cerune CLI; relevant integration tests skip when it is unavailable.

CI uses [setup-cerune](https://github.com/Cerune-Lang/setup-cerune) to test with release 0.12.0. To try a development build, change `PATH` and restart Tint*. When the `observe` line in `cerune --help` lists `--emit`, Tint* collects multiple outputs from one compilation.

When `observe` lists both `obj` and `obj-origins`, enabling Native SSA also collects `program.o` from the same compilation. Toggle origin annotations to include or omit origin symbols in the Object panel. See the [CLI command table (Japanese)](playground-architecture.md#cerune-cli).

`observe_matches_individual_emissions` checks the text sent to the panels against individual commands for all eight combinations of Windows or Linux target, Native SSA, and origin annotations. On compilers that support object selection, it also checks the manifest for the matching LIR and assembly and the set of files saved.

## Clang and QBE

C ASM and LLVM ASM require `clang`; QBE ASM requires `qbe`. On Windows, QBE is invoked through WSL. Outputs requiring missing tools are shown as `unavailable`.

Run `clang --version` in the environment that starts Tint*. Use a version that understands `ptr` in LLVM IR. We verified both C and LLVM assembly for a Linux target with Clang 18 on Ubuntu. On Linux, Tint* runs `qbe` directly from the same environment’s `PATH`.

## Local HTTP mode

The desktop application starts an HTTP server in its own process. To run it separately:

```sh
cargo run -p tint-server
npm run build
npm run preview
```

Append `?server=<base_url>&token=<token>` to the browser URL using values printed by `tint-server`. The server listens only on `127.0.0.1`. Keep the token private.

## Browser WASM version

`experiments/wasm` expects a sibling Cerune directory:

```text
workspace/
├── Cerune/
└── Tint-St/
```

Use the Cerune commit pinned by `CERUNE_REF` in the [Pages workflow](../.github/workflows/pages.yml) in the sibling `Cerune/` directory. The tests compare IR, MIR and VM output for `examples/packet_log.ceru`, `examples/parcel_totals.ceru` and `examples/point_path.ceru`.

Install Rust’s `wasm32-unknown-unknown` target and `wasm-pack`, then run the following in `Tint-St/`.

```sh
npm ci
npm run test:wasm
npm run build:pages
node --test scripts/check-wasm.mjs
```

`npm run test:wasm` checks diagnostics and evaluation order in Rust. `npm run build:pages` recreates `public/wasm/`. The last command loads the generated WebAssembly directly in Node.js.
