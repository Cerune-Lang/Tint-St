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

ブラウザ版、デスクトップ版、ローカル HTTP 版で試せます。次の例を入力し、**Modules** を選んで **Emit** を押します。

```cerune
import "std:num::format" as fmt;
print(fmt::decimal_u64(7u64));
```

`fmt ← std:num::format` を選ぶと、Cerune が返した標準モジュールの本文が開きます。一覧には標準モジュールの中の `import` も表示されます。大文字と小文字を含めて名前が一致すると、その行から読み込み先を開けます。

ブラウザ版で新しいタブに入力した場合は、一覧の `<memory>` を選ぶと入力中のコードに戻ります。ファイルを開いた場合は、そのファイル名を選びます。

**Save** で編集した内容をコピーとして保存すると、そのファイルの診断が始まります。

## 500 g を超える荷物を選ぶ

`Grams` は重さをグラムで表すために付けた `i64` の別名です。`filter` は荷物の重さを一つずつ `heavy` に渡します。`heavy` が `true` を返したときの重さが、元の順に結果の配列に入ります。デスクトップ版とローカル HTTP 版では、型別名と `filter` に対応した Cerune CLI を使います。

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

1. **Modules** で **Emit** を押します。`type Grams → i64` の `Grams` を選ぶと、3 行目の別名が選択されます。右側の `i64` を選ぶと、元の型に移ります。
2. **2 uses** を開きます。この例を 1 行目から入力すると、`5:18` は引数 `weight` の型、`9:12` は配列 `selected` の要素の型を指します。行と列は 1 から数えます。
3. `transform ← std:collections::transform` を開きます。`filter` の中で `invoke(matches, items[index])` を探します。この式が `heavy` を呼び出します。
4. 元のタブに戻り、**IR** で **Emit** を押します。`heavy` の引数 `weight` の型は `i64` と表示されます。
5. **Execution** で **VM** を選び、**Run** を押すと `[620, 550]` が表示されます。`weight > 500` を `weight > 700` に変えてもう一度実行すると、該当する荷物が 0 個になり、`else` の `none` が表示されます。

別名の位置は Cerune が返したソース記録から読み取ります。別名の情報がない版では、ファイルと `import` の一覧が表示されます。別のファイルへ移ったら **Emit** でそのファイルの一覧を表示します。移動先のタブを編集中なら、内容を確認して保存してから、元のタブで再度 **Emit** を押します。

## 月の絵文字はどこから始まるか

[scalar_positions.ceru](https://github.com/Cerune-Lang/Cerune/blob/b9a9f998906edbf0e1c947981e69000671307337/examples/scalar_positions.ceru) をエディタに貼り付けて実行します。`港のCafe\u{301}🌙` の先頭を 0 として数えると、月にはバイト位置 12 から 15 までを使います。`s ← std:string::scalars` を開くと、`fold` が読み取った文字の末尾を次の開始位置に使う様子を追えます。

末尾に次の行を追加してみましょう。

```cerune
print(s::next(label, 13));
```

13 は月を表す 4 バイトの途中です。実行結果の最後に `Inside{}` が増えます。13 を 16 に変えると、文字列の末尾を表す `End{}` になります。

## トレーに残っている荷物だけを探す

トレーに置ける荷物は 3 個です。最後の 620 g の荷物を取り出し、個数を 2 に直しました。記録に残った 620 g を検索に含めるとどうなるでしょうか。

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

**Run** を押します。最初の検索は 320 g と 460 g を調べて `None{}`、全 3 枠を調べると `Some{value: 2}` です。`count: 3` に戻して 2 行を比べてみましょう。

**IR** で `array.borrow-fixed` を探すと、`tray` の `grams` を関数に貸す箇所が分かります。Web 版に同梱の処理系か、Cerune v0.14.0 の開発版で試せます。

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

ブラウザ版は、入力したソースと同梱の `std:` モジュールから **Sources**、**Modules**、**IR**、**Bytecode**、**WAT** を表示します。実行経路は IR・MIR・VM です。途中でエラーが起きた場合は、そこまでの出力と停止した場所を読めます。

`import "./lib.ceru" as lib;` のように手元のファイルを参照する場合はデスクトップ版かローカル HTTP 版を使います。SSA、ネイティブ生成、Compare、Snapshot もこの2つの環境で使えます。

ローカルHTTP版ではCerune CLIと外部ツールを使えます。[接続手順](../development.ja.md#ローカルhttp版)
