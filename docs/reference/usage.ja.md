# Tint* の使い方

[English](usage.en.md) · [README](../../README.md)

## 起動

[ブラウザ版](https://tint.hokutaka.dev/)はCeruneのWASM版で実行します。デスクトップ版はCerune CLIをインストールして `npm run tauri dev` で起動します。

[開発手順](../development.ja.md)

## 画面

| 項目 | 操作 |
| --- | --- |
| Emit | Ceruneのコード生成結果を取得（ソースは実行しない） |
| Pipeline | Sources、IR、MIR、SSA、SSA Map、SSA→MIR、Manifest |
| Backends | C、LLVM、QBE、WAT、Native LIR / ASM / Object、VM Bytecode |
| Execution | IR / MIR / SSA / VMを一つ選んで実行 |
| Compare | Windows x64 / Linux x86-64の生成結果を比較 |
| Modules | 読み込んだファイルや標準モジュールを開く |
| Snapshot / History | 出力を保存し、現在の生成結果と比較 |

編集中にエラーが見つかると、Cerune が報告した先頭の文字に下線が付きます。例えば `print("青🌙");print(missing);` では、`m` の直前にカーソルを置くと、下線の始まりと同じ `1:19` が表示されます。列は1から数え、🌙 は1文字、基底文字と結合文字はそれぞれ1文字として扱います。

保存を押した時点の本文を書き込みます。書込み中もほかのタブに移ったり、編集を続けたりできます。その後の編集を含めるには、もう一度保存してください。開いているファイルを選び直すと、編集中の本文を保ったまま元のタブに戻ります。

| 利用環境 | 保存先と相対パスの扱い |
| --- | --- |
| デスクトップ | 「開く」や「保存」でファイルを選びます。名前を変更した直後の保存では新しいパスを確認します。相対パスの `import` はソースのあるフォルダから探します。 |
| ブラウザ | ファイル名でタブを識別します。ほかのフォルダにある同名ファイルを開くときは、先に元のタブを閉じます。保存先の変更には「名前を付けて保存」を使います。ブラウザが直接書込みに対応していない場合はコピーをダウンロードします。 |
| ブラウザとローカルHTTP | ブラウザで選んだファイルの相対パスは、サーバーの作業フォルダから探します。手元のファイル名を変えるときは「名前を付けて保存」を使います。 |

初回保存、別名保存、ファイル名の変更時にも診断を更新します。Modulesから開いたファイルは最初の保存時に保存先を選びます。

## 標準モジュールの中を読む

デスクトップ版とローカル HTTP 版で、次の例を入力し、**Modules** を選んで **Emit** を押します。

```cerune
import "std:num::format" as fmt;
print(fmt::decimal_u64(7u64));
```

`fmt ← std:num::format` を選ぶと、Cerune が返した標準モジュールの本文が開きます。一覧には標準モジュールの中の `import` も表示されます。大文字と小文字を含めて名前が一致すると、その行から読み込み先を開けます。

**Save** で編集した内容をコピーとして保存すると、そのファイルの診断が始まります。

## 改行や空の出力を確かめる

**Execution** で **VM** を選び、次の例を一つずつ **Run** します。成功すると、返された文字列の UTF-8 バイト数が表示されます。**Escapes** で、再実行せずに通常表示と 1 行の JSON 文字列を切り替えられます。

| 入力するコード | Escapes の表示 | バイト数 |
| --- | --- | ---: |
| `print("青\r\n\0");` | `"青\r\n\u0000\n"` | 7 |
| `print("");` | `"\n"` | 1 |
| `n: i64 = 0;` | `""` | 0 |

「青」は 3 バイト、CR（`\r`）、LF（`\n`）、NUL（`\u0000`）は各 1 バイトです。`print` は末尾に LF を一つ加えます。

**Snapshot** はどちらの表示でも元の文字列を保存します。実行失敗時の表示と **History** の差分表示は、**Escapes** を切り替えても変わりません。

## 実行が途中で止まったとき

デスクトップ版とローカルHTTP版では、Runした経路のタブで、停止までの出力（`[stdout]`）、診断（`[stderr]`）、終了状態の順に確認できます。空の欄は省略します。各欄はCLIが出した順序を保ちます。

RunやCompareの途中でタブを切り替えても、開始したタブで進行状況や結果を確認できます。失敗の詳細はタブ内に留め、Snapshotには成功時の出力を保存します。出力が空のまま正常終了した場合も保存できます。

本文を編集したりファイルの場所が変わったりすると、結果欄が初期表示に戻ります。変更前に始めた処理の結果は、後から届いても保存対象から外れます。ヒープ上限を変えると実行・生成・比較の結果が消え、ターゲットだけを変えると生成結果が消えます。折り返し表示の変更では結果を保持します。

History は選択中のタブの出力を比較します。古い履歴にそのタブの記録がないときは `No saved output`、再実行が必要なときは `No current output` と表示します。

## ショートカット

| キー | 操作 |
| --- | --- |
| `Ctrl+Enter` | Emit |
| `Ctrl+O` | 開く |
| `Ctrl+S` | 保存 |
| `Ctrl+Shift+S` | 名前を付けて保存 |
| `Ctrl+G` | 指定行へ移動 |

## ネイティブ生成

- **Target:** `x86_64-pc-windows-msvc` または `x86_64-unknown-linux-gnu`
- **Origins:** 生成コードのNodeIdとUTF-8バイト位置を表示し、元のCeruneソースへ移動
- **Native SSA:** SSAを経由してNative LIR / ASM / Objectを生成
- **Object:** COFF / ELFのSections、Symbols、Origin Symbols、Relocationsを表示
- **str heap / arr heap:** Ceruneに渡すヒープ上限を指定

C ASMとLLVM ASMにはClang、QBE ASMにはQBEを使います。

## ブラウザ版の制限

WASM版で利用できるのは、Sources・IR・Bytecode・WATの表示とIR / MIR / VMの実行です。ネイティブ生成、SSA、Compare、Modules、Snapshotは利用できません。

ローカルHTTP版ではCerune CLIと外部ツールを使えます。[接続手順](../development.ja.md#ローカルhttp版)
