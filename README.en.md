<div align="center">

# Tint*

[日本語](README.md) | English

Tint* is a visual tool for inspecting [Cerune](https://github.com/Cerune-Lang/Cerune) compilation and execution results.

[Try in your browser](https://tint.hokutaka.dev/) · [Usage](docs/reference/usage.en.md) · [Development](docs/development.en.md) · [Technical docs](docs/README.md)

![Tint* screenshot](images/image.png)

</div>

## Try it

[Run Cerune in your browser](https://tint.hokutaka.dev/) and [open a standard module](docs/reference/usage.en.md#read-a-standard-module) to see how a function works.

To use the desktop version, install the Cerune CLI from the [latest Cerune release](https://github.com/Cerune-Lang/Cerune/releases/latest) and add it to your PATH.

After installation, restart your terminal or IDE and run `cerune --version` to verify the active version. Tint* has been tested with Cerune v0.13.0.

Building the desktop version also requires the [Tauri development prerequisites](docs/development.en.md).

```sh
git clone https://github.com/Cerune-Lang/Tint-St.git
cd Tint-St
npm ci
npm run tauri dev
```

To build the desktop application:

```sh
npm run tauri build
```

## Features

- **Inspect:** Cerune IR / MIR / SSA, C, LLVM IR, QBE IR, WAT, x86-64 assembly, object files, bytecode
- **Execute:** Run IR / MIR / SSA / VM explicitly
- **Compare:** Windows/Linux generated output, source locations, saved snapshots

Browser and desktop features differ. See [usage and shortcuts](docs/reference/usage.en.md).

## Documentation

[Documentation index](docs/README.md) · [Implementation](docs/playground-architecture.md)

## License

[MIT](LICENSE-MIT) or [Apache-2.0](LICENSE-APACHE).
