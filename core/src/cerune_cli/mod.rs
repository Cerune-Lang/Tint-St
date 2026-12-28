//! Tint* から Cerune CLI を呼び出し、画面に表示する結果を作ります。
//!
//! - `process` は一時ファイルを用意してコマンドを起動します。
//! - `observe` は `cerune observe` の生成物を各パネルに対応付けます。
//! - `object` はオブジェクトファイルを解析します。
//! - `toolchain` は Clang と QBE でアセンブリを生成します。
//! - `execute` は選択した経路で対象プログラムを実行します。
//! - `diagnostics` は `cerune check` の診断を読み取ります。
//! - `modules` は `cerune emit-sources` から各ファイルの本文を取得します。
//! - `compare` は Windows 向けと Linux 向けの出力を `diff` で比較します。

mod compare;
mod diagnostics;
mod diff;
mod execute;
mod modules;
mod object;
mod observe;
mod process;
mod toolchain;

pub use compare::compare;
pub use diagnostics::check_diagnostics;
pub use diff::diff_lines;
pub use execute::execute;
pub use modules::load_modules;
pub use observe::observe;
