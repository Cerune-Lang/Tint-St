//! Cerune コンパイラをブラウザで動かすための実験的な WASM ラッパです。
//!
//! `cerune-lang` の公開ライブラリ API をそのまま呼び出します。ネイティブ
//! ツール（clang / qbe / llvm）に依存する機能は提供せず、フロントエンドと
//! インタプリタ（IR / MIR / VM）とテキスト生成のみを公開します。
//!
//! ビルド例:
//!
//! ```sh
//! cd experiments/wasm
//! wasm-pack build --release --target web
//! ```

use serde::Serialize;
use wasm_bindgen::prelude::*;

use cerune_lang::{
    bytecode, codegen,
    diagnostic::Diagnostic,
    ir, ir_executor, mir, mir_executor,
    modules::{self, Compilation},
    source::{SourceId, SourceLocation, SourceMap},
};

#[derive(Serialize)]
struct DiagnosticDto {
    line: usize,
    column: usize,
    message: String,
    severity: &'static str,
}

fn diagnostic(sources: &SourceMap, error: &Diagnostic, message: String) -> DiagnosticDto {
    // 標準モジュール内の位置は本文に残し、エディタ上では入力した行だけを示します。
    let location = error.primary_span().and_then(|span| {
        let entry = sources.files().next()?;
        if span.source_id() != SourceId::ANONYMOUS && span.source_id() != entry.id() {
            return None;
        }
        SourceLocation::from_offset(entry.text(), span.start())
    });
    DiagnosticDto {
        line: location.map_or(1, |p| p.line()),
        column: location.map_or(1, |p| p.column()),
        message,
        severity: "error",
    }
}

fn prepare(source: &str) -> Result<(Compilation, ir::Program), DiagnosticDto> {
    let app = modules::from_source(source)
        .map_err(|e| diagnostic(&e.sources, &e.diagnostic, e.render()))?;
    let program = app
        .to_ir()
        .map_err(|e| diagnostic(&app.sources, &e, app.render(&e)))?;
    Ok((app, program))
}

fn compile(source: &str) -> Result<(Compilation, ir::Program), String> {
    prepare(source).map_err(|issue| issue.message)
}

fn stopped(output: &str, message: String) -> String {
    let separator = if output.is_empty() || output.ends_with('\n') {
        ""
    } else {
        "\n"
    };
    format!("{output}{separator}{message}")
}

/// ブラウザ内で提供できる機能のフラグを返します。
#[wasm_bindgen]
pub fn capabilities() -> String {
    "{\"check\":true,\"observe\":true,\"execute\":true,\
\"compare\":false,\"modules\":true,\"snapshots\":false,\"rename\":false,\
\"outputs\":[\"sources\",\"ir\",\"bytecode\",\"wat\",\
\"irOutput\",\"mirOutput\",\"vmOutput\",\"modules\"],\
\"executionPaths\":[\"ir\",\"mir\",\"vm\"],\
\"native\":false,\"heapLimits\":false}"
        .to_owned()
}

/// 構文・意味検査を行い、診断を JSON 配列で返します。
#[wasm_bindgen]
pub fn check(source: &str) -> String {
    let diagnostics = prepare(source).err().into_iter().collect::<Vec<_>>();
    serde_json::to_string(&diagnostics).expect("diagnostics contain strings and positions")
}

/// 入力したソースと、そこから読み込んだ標準モジュールを一覧にします。
#[wasm_bindgen]
pub fn emit_sources(source: &str) -> Result<String, String> {
    let (app, _) = compile(source)?;
    Ok(app.source_manifest())
}

/// Cerune IR のテキスト表現を返します。
#[wasm_bindgen]
pub fn emit_ir(source: &str) -> Result<String, String> {
    let (_, program) = compile(source)?;
    Ok(ir::text::emit(&program))
}

/// Cerune bytecode のテキスト表現を返します。
#[wasm_bindgen]
pub fn emit_bytecode(source: &str) -> Result<String, String> {
    let (app, program) = compile(source)?;
    let code = bytecode::lower(&program).map_err(|e| app.render(&e))?;
    Ok(bytecode::format_program(&code))
}

/// WebAssembly テキスト（WAT）を返します。
#[wasm_bindgen]
pub fn emit_wat(source: &str) -> Result<String, String> {
    let (app, program) = compile(source)?;
    codegen::emit_wat(&program).map_err(|e| app.render(&e))
}

/// 指定した経路でプログラムを実行し、標準出力相当の文字列を返します。
#[wasm_bindgen]
pub fn execute(source: &str, path: &str) -> Result<String, String> {
    let (app, program) = compile(source)?;
    match path {
        "ir" => {
            ir_executor::run(&program).map_err(|e| stopped(e.output(), app.render(&e.diagnostic())))
        }
        "mir" => {
            let lowered = mir::lower(&program).map_err(|e| app.render(&e.diagnostic()))?;
            mir_executor::run(&lowered)
                .map_err(|e| stopped(e.output(), app.render(&e.diagnostic())))
        }
        "vm" => {
            let code = bytecode::lower(&program).map_err(|e| app.render(&e))?;
            cerune_lang::run_bytecode(&code)
                .map_err(|e| stopped(e.vm_error().output(), app.render_execution(&e)))
        }
        _ => Err(format!("unsupported execution path: {path}")),
    }
}

#[cfg(test)]
mod tests {
    use super::{capabilities, check, emit_bytecode, emit_ir, emit_sources, emit_wat, execute};

    #[test]
    fn capabilities_describe_supported_outputs() {
        let capabilities = capabilities();

        assert!(capabilities.contains("\"modules\":true"));
        assert!(capabilities.contains("\"outputs\""));
        assert!(capabilities.contains("\"sources\""));
        assert!(capabilities.contains("\"bytecode\""));
        assert!(capabilities.contains("\"wat\""));
        assert!(capabilities.contains("\"executionPaths\""));
        assert!(capabilities.contains("\"native\":false"));
    }

    #[test]
    fn sources_include_the_entry_and_bundled_imports() {
        let source = include_str!("../../../../Cerune/examples/packet_log.ceru");
        let bundle: serde_json::Value =
            serde_json::from_str(&emit_sources(source).unwrap()).unwrap();
        assert_eq!(bundle["schema"], "cerune-sources-v1");
        let files = bundle["files"].as_array().unwrap();
        assert_eq!(files[0]["name"], "<memory>");
        assert_eq!(files[0]["text"], source);
        for name in ["std:num::format", "std:option", "std:ascii"] {
            let mut matches = files.iter().filter(|file| file["name"] == name);
            let file = matches.next().unwrap();
            assert_eq!(file["kind"], "standard");
            assert!(!file["text"].as_str().unwrap().is_empty());
            assert!(matches.next().is_none(), "{name}");
        }
    }

    #[test]
    fn sources_reject_external_files_and_invalid_programs() {
        for (source, reason) in [
            (r#"import "lib.ceru" as lib;"#, "relative imports require"),
            (r#"import "std:missing" as m;"#, "unknown standard module"),
            ("print(missing);", "missing"),
        ] {
            let error = emit_sources(source).unwrap_err();
            assert!(error.contains(reason), "{error}");
        }
    }

    #[test]
    fn examples_run_from_editor_text_on_each_path() {
        for (source, expected) in [
            (
                include_str!("../../../../Cerune/examples/packet_log.ceru"),
                "packet=0007 flags=0x0a delta=-003\n",
            ),
            (
                include_str!("../../../../Cerune/examples/parcel_totals.ceru"),
                "1650\n[500, 550, 500]\n1650\n",
            ),
            (
                include_str!("../../../../Cerune/examples/point_path.ceru"),
                "(10, 20)\n(15, 22)\ntrue\n",
            ),
            (
                "fn add(x: i64, y: i64) -> i64:\n    return x + y;\nlet n: = 4; print(n.add(3));",
                "7\n",
            ),
        ] {
            assert_eq!(check(source), "[]");
            for path in ["ir", "mir", "vm"] {
                assert_eq!(execute(source, path).unwrap(), expected, "{path}");
            }
        }
    }

    #[test]
    fn check_emit_and_run_report_the_same_source_location() {
        for (source, reason, line, column) in [
            (
                "print(1);\nif true:\nprint(2);",
                "expected an indented statement",
                2,
                8,
            ),
            (
                "fn array_empty<T>() -> [T] { return array_empty::<T>(); }",
                "reserved name `array_empty`",
                1,
                4,
            ),
            (
                "import \"std:num::format\" as fmt;\nprint(missing);",
                "missing",
                2,
                7,
            ),
        ] {
            let diagnostics: serde_json::Value = serde_json::from_str(&check(source)).unwrap();
            let issue = &diagnostics[0];
            assert_eq!(issue["line"], line);
            assert_eq!(issue["column"], column);
            let message = issue["message"].as_str().unwrap();
            assert!(message.contains(reason), "{message}");
            assert!(message.contains(&format!("{line}:{column}")), "{message}");
            for emit in [emit_sources, emit_ir, emit_bytecode, emit_wat] {
                assert_eq!(emit(source).unwrap_err(), message);
            }
            for path in ["ir", "mir", "vm"] {
                assert_eq!(execute(source, path).unwrap_err(), message);
            }
        }
    }

    #[test]
    fn runtime_errors_keep_prior_output_and_the_stopping_expression() {
        let source = "print(7);\nz: i64 = 0;\nprint(1 / z);\nprint(9);";
        for path in ["ir", "mir", "vm"] {
            let error = execute(source, path).unwrap_err();
            assert_eq!(error.lines().next(), Some("7"), "{path}");
            assert_eq!(error.lines().count(), 2, "{error}");
            assert!(error.contains("zero") && error.contains("3:7"), "{error}");
        }
    }

    #[test]
    fn check_reports_a_diagnostic_for_invalid_source() {
        let diagnostics = check("print(missing);");

        assert!(diagnostics.contains("missing"));
    }

    #[test]
    fn check_accepts_valid_source() {
        assert_eq!(check("integer: i64 = 1 + 2; print(integer);"), "[]");
    }

    #[test]
    fn emit_ir_reports_resolved_types() {
        let ir = emit_ir("x: i64 = 40 + 2; print(x);").expect("ir should be emitted");

        assert!(ir.contains("Cerune IR"));
    }

    #[test]
    fn execute_runs_the_vm() {
        let output = execute("integer: i64 = 1 + 2; print(integer);", "vm").expect("vm should run");

        assert_eq!(output.trim(), "3");
    }

    #[test]
    fn execute_rejects_unknown_paths() {
        assert!(execute("print(1);", "jvm").is_err());
    }
}
