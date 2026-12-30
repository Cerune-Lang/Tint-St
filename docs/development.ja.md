# Tint* の開発

[English](development.en.md) · [README](../README.md)

## 必要なもの

- Node.js / npm、Rust / Cargo
- [Tauri v2の開発環境](https://v2.tauri.app/start/prerequisites/)（デスクトップ版）
- [Cerune CLI](https://github.com/Cerune-Lang/Cerune)（デスクトップ・ローカルHTTP版）

Cerune CLIをソースからインストールする場合：

```sh
git clone https://github.com/Cerune-Lang/Cerune.git
cd Cerune
cargo install --path .
cerune --version
```

Cerune本体を更新した後は `cargo install --path . --force` でCLIを再インストールします。

## デスクトップ

```sh
git clone https://github.com/Cerune-Lang/Tint-St.git
cd Tint-St
npm ci
npm run tauri dev
```

アプリのビルドは `npm run tauri build` です。

## テスト

```sh
npm test
cargo check
cargo test
```

`cargo test -p tint-core --test cerune_cli_integration`はCerune CLIを使います。CLIがない環境では対応する統合テストがスキップされます。

CI は [setup-cerune](https://github.com/Cerune-Lang/setup-cerune) で公開版 0.12.0 を入れて試験します。開発版を試すときは `PATH` を切り替え、Tint* を再起動してください。`cerune --help` の `observe` 行に `--emit` があると、複数の出力をまとめて取得します。

Native SSA をオンにすると、`observe` の出力一覧に `obj` と `obj-origins` がある版では、同じコンパイルから `program.o` も取得できます。出所表示を切り替えると、Object パネルに表示する出所シンボルの有無も変わります。[CLI の使い分け](playground-architecture.md#cerune-cli) を参照してください。

`observe_matches_individual_emissions` は Windows・Linux 向け、Native SSA、出所表示を組み合わせた8通りで、画面に渡す内容を個別の生成結果と照合します。オブジェクトを選べる版では、生成元の LIR と ASM、保存したファイルの一覧もマニフェストで確かめます。

## ClangとQBE

C ASMとLLVM ASMには `clang`、QBE ASMには `qbe` を使います。WindowsではWSL経由でQBEを起動します。未導入の場合、対応する出力は`unavailable`となります。

`clang --version` で Tint* を起動する環境の Clang を確認してください。LLVM IR に含まれる `ptr` を読める版が必要です。Ubuntu で Clang 18 を使い、Linux 向けの C と LLVM IR の両方から ASM を表示できることを確認しました。Linux では `qbe` を同じ環境の `PATH` から直接起動します。

## ローカルHTTP版

デスクトップアプリは同じプロセス内でHTTPサーバーを起動します。単独で動かす場合：

```sh
cargo run -p tint-server
npm run build
npm run preview
```

`tint-server`が表示する`base_url`と`token`を、ブラウザのURLに `?server=<base_url>&token=<token>` として渡します。サーバーは `127.0.0.1` だけで待ち受けます。トークンを公開しないでください。

## ブラウザWASM版

`experiments/wasm`は兄弟ディレクトリのCeruneを参照します。

```text
workspace/
├── Cerune/
└── Tint-St/
```

[Pages の設定](../.github/workflows/pages.yml)にある `CERUNE_REF` と同じコミットを兄弟フォルダの `Cerune/` に用意します。`examples/packet_log.ceru`、`examples/parcel_totals.ceru`、`examples/point_path.ceru` を使って、同じソースの結果を IR・MIR・VM で比較します。

Rust の `wasm32-unknown-unknown` ターゲットと `wasm-pack` を用意して、`Tint-St/` で実行します。

```sh
npm ci
npm run test:wasm
npm run build:pages
node --test scripts/check-wasm.mjs
```

`npm run test:wasm` は Rust から診断と実行順を検査します。`npm run build:pages` は `public/wasm/` を作り直します。最後のコマンドは生成した WebAssembly を Node.js で直接読み込みます。
