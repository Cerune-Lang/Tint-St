# Tint* の実装

[資料一覧](README.md) · [使い方](reference/usage.ja.md)

## 起動方法

| 方法 | 関連ファイル | Ceruneの処理 |
| --- | --- | --- |
| Tauri | `src/backend-tauri.ts` / `src-tauri/` | RustからCerune CLIを起動 |
| ローカルHTTP | `src/backend-http.ts` / `tint-server/` | HTTPから`core/`を呼び出す |
| ブラウザWASM | `src/backend-wasm.ts` / `experiments/wasm/` | ブラウザ内でCeruneライブラリを実行 |

`src/environment.ts`がTauri、WASM、`?server=...&token=...`付きのローカルHTTPを選択します。

## Cerune CLI

| 操作 | CLI |
| --- | --- |
| 編集中の診断 | `cerune check` |
| IR / MIR / SSA / Native LIR | `cerune observe --ssa --lir` |
| 生成物 | `observe --emit` でまとめて取得。個別に取り出すときは各 `emit-*` を使う |
| 実行 | `cerune run` / `run-mir` / `run-mir --ssa` / `run-vm` |
| importしたファイル | `cerune emit-sources` |

デスクトップ版とローカルHTTP版は、初回の観測時に `cerune --help` で `observe` の `--emit` 対応を確認します。対応版では C、LLVM、QBE、WAT、バイトコードを同じ HIR から作ります。従来版では `observe` と個別コマンド7回で取得します。C の生成にも画面で選んだターゲットを渡します。

SSA パネルのために、Tint* は常に `observe --ssa --lir` を実行します。このとき Cerune は SSA を通る前と後の LIR を両方保存し、オブジェクトは SSA を通った命令から作ります。Native SSA をオフにしたときは、表示する命令に合わせて `emit-obj` で SSA を通る前のオブジェクトを取得します。

`observe` の出力一覧に `obj` と `obj-origins` がある版では、次のようにファイルを選びます。

| Native SSA | 出所表示 | 一括出力から使う Native ファイル | 追加のコマンド |
| --- | --- | --- | --- |
| オフ | オフ | LIR | `emit-asm`、`emit-obj` |
| オフ | オン | LIR、`program.origins.s` | `emit-obj` |
| オン | オフ | SSA 経由の LIR、`program.s`、`program.o`（`--emit obj`） | なし |
| オン | オン | SSA 経由の LIR、`program.ssa.origins.s`、`program.o`（`--emit obj-origins`） | なし |

Object パネルは `program.o` からセクション、シンボル、再配置情報を直接読み取ります。上の指定なら、機械語一覧や命令の位置表、出所の JSON を書き出す分の一時領域を節約できます。

`--emit` でオブジェクトを選べない版では、表の3行目で `emit-obj` を追加し、4行目で `observe` に `--object` を付けます。生成エラーやファイルの欠落は観測のエラーとして表示します。

C ASM / LLVM ASM には Clang、QBE ASM には QBE を使います。対象プログラムは「実行」で動かします。

`src/origins.ts`は生成コードにあるNodeIdとUTF-8バイト位置を読んで元のソースの該当部分を選択します。

## TypeScriptのインターフェース

- `src/backend.ts`（`TintBackend`）: 診断、生成、実行、比較、モジュール読込、履歴操作
- `src/host.ts`（`TintHost`）: ファイルの開閉・保存、ウィンドウタイトル
- `src/capabilities.ts`: 各実行方法で使える項目を選択

WASM版で生成できるのは Sources / Modules / IR / Bytecode / WAT、実行できるのは IR / MIR / VM です。比較やネイティブ生成には CLI を使います。

`modules::from_source` がエディタの文字列と同梱の `std:` を読み、`to_ir` が名前と型を検査します。Modules はそのときのファイル一覧を `cerune-sources-v1` で受け取ります。入力したソースの名前は `<memory>` です。ファイル名を選んで開いたときだけ、画面でその名前に置き換えます。相対パスを指定すると、ブラウザ版ではその `import` の位置にエラーが出ます。

Check・Emit・Run は同じ診断処理を使います。実行中に停止した場合は、実行器が保持している出力に診断を添えます。

## ローカルHTTP

`tint-server/`は`127.0.0.1`で待ち受け、`/health`以外にはBearerトークンを要求します。環境変数`TINT_SERVER_PORT`と`TINT_SERVER_TOKEN`で設定できます。Tauriアプリでは同じプロセス内のスレッドで起動します。

`src/host-web.ts`はFile System Access APIを使い、利用できないブラウザではファイル選択・ダウンロードで代用します。

## ビルド

- デスクトップ: `npm run tauri dev` / `npm run tauri build`
- HTTP: `cargo run -p tint-server`
- WASM: `npm run build:pages`（`scripts/prepare-wasm.mjs`）
- GitHub Pages: `.github/workflows/pages.yml`（Ceruneとツールのバージョンを固定）

[開発手順](development.ja.md)
