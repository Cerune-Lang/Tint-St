//! 実際の `cerune` CLI を呼び出す統合テストです。
//!
//! 外部コマンドを使わない単体テスト（各サブモジュール内の `#[cfg(test)]`）とは分離して、
//! ここでは Cerune 本体との連携を検証します。`cerune` が見つからない環境ではスキップします。

use std::process::Command;

use tint_core::cerune_cli;
use tint_core::interface::{
    CheckRequest, CompareKind, CompareRequest, ExecuteRequest, ExecutionPath, ModulesRequest,
    ObserveRequest, Target,
};

const VALID: &str = "integer: i64 = 1 + 2;\nprint(integer);";

fn skip_if_unavailable() -> bool {
    match Command::new("cerune").arg("--version").output() {
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            eprintln!("skipping: cerune was not found in PATH");
            true
        }
        Err(error) => panic!("failed to start cerune: {error}"),
        Ok(output) => {
            assert!(output.status.success(), "cerune --version failed: {output:?}");
            false
        }
    }
}

fn stdout(command: &mut Command) -> String {
    let output = command.output().expect("start cerune");

    assert!(
        output.status.success(),
        "{command:?} failed ({}): {}",
        output.status,
        String::from_utf8_lossy(&output.stderr),
    );

    String::from_utf8(output.stdout).expect("UTF-8 output from cerune")
}

#[test]
fn check_reports_no_diagnostics_for_valid_source() {
    if skip_if_unavailable() {
        return;
    }

    let request = CheckRequest {
        source: VALID.to_owned(),
        source_path: None,
    };

    let diagnostics = cerune_cli::check_diagnostics(request).expect("check should succeed");

    assert!(diagnostics.is_empty());
}

#[test]
fn check_reports_a_diagnostic_for_invalid_source() {
    if skip_if_unavailable() {
        return;
    }

    let request = CheckRequest {
        source: "integer: i64 = missing;\nprint(integer);".to_owned(),
        source_path: None,
    };

    let diagnostics = cerune_cli::check_diagnostics(request).expect("check should succeed");

    assert!(!diagnostics.is_empty());

    assert_eq!(diagnostics[0].line, 1);

    assert_eq!(diagnostics[0].column, 16);
}

#[test]
fn observe_matches_individual_emissions() {
    if skip_if_unavailable() {
        return;
    }

    // 分岐後に値を使うと、通常の MIR と SSA から戻した MIR で命令の並びが変わります。
    let source = r#"fn select(flag: bool) -> i64 {
    mut count: i64 = 0;
    if flag { count = 1; } else { count = 2; }
    return count;
}
print(select(true));"#;

    let help = stdout(Command::new("cerune").arg("--help"));
    let observe_help = help
        .lines()
        .find(|line| line.trim_start().starts_with("cerune observe "))
        .expect("observe usage");

    let schema = if observe_help.contains("--emit ") {
        "cerune-observation-v11"
    } else {
        "cerune-observation-v4"
    };

    let selectable_object = help.lines().any(|line| {
        let names: Vec<_> = line.split([',', ' ']).collect();

        line.trim_start().starts_with("--emit:") && names.contains(&"obj") && names.contains(&"obj-origins")
    });

    struct Source(std::path::PathBuf);

    impl Drop for Source {
        fn drop(&mut self) {
            let _ = std::fs::remove_file(&self.0);
        }
    }

    let path = std::env::temp_dir()
        .join(format!("tint-emissions-{}.ceru", std::process::id()));

    let mut file = std::fs::File::create_new(&path).unwrap();
    let input = Source(path);
    std::io::Write::write_all(&mut file, source.as_bytes()).unwrap();
    drop(file);

    let emit = |command: &str, args: &[&str]| {
        stdout(
            Command::new("cerune")
                .arg(command)
                .arg(&input.0)
                .args(args)
                .args(["--string-heap-limit", "512", "--array-heap-limit", "1024"]),
        )
    };

    let ir = emit("emit-ir", &[]);
    let mir = emit("emit-mir", &[]);
    let ssa = emit("emit-mir", &["--ssa"]);
    let bytecode = emit("emit-bytecode", &[]);
    let wat = emit("emit-wat", &[]);

    for target in [Target::WindowsX64, Target::LinuxX64] {
        let triple = target.as_str();
        let args = ["--target", triple];
        let c = emit("emit-c", &args);
        let qbe = emit("emit-qbe", &args);
        let llvm = emit("emit-llvm", &args);
        let llvm_origins = emit("emit-llvm", &["--target", triple, "--annotate-origins"]);

        for native_ssa in [false, true] {
            let mut native = args.to_vec();

            if native_ssa {
                native.push("--ssa");
            }

            let lir = emit("emit-lir", &native);

            for annotate_origins in [false, true] {
                let case = format!("{triple} SSA={native_ssa} origins={annotate_origins}");
                let mut asm_args = native.clone();

                if annotate_origins {
                    asm_args.push("--annotate-origins");
                }

                let asm = emit("emit-asm", &asm_args);
                let expected_llvm = if annotate_origins { &llvm_origins } else { &llvm };

                let request = ObserveRequest {
                    source: source.to_owned(),
                    source_path: None,
                    target,
                    annotate_origins,
                    native_ssa,
                    string_heap_limit: Some(512),
                    array_heap_limit: Some(1024),
                };

                let view = cerune_cli::observe(request)
                    .unwrap_or_else(|error| panic!("{case}: {error}"));

                let manifest: serde_json::Value = serde_json::from_str(&view.manifest).unwrap();

                assert_eq!(manifest["schema"], schema, "{case}");
                assert_eq!(manifest["target"], triple, "{case}");
                assert_eq!(manifest["executed"], false, "{case}");
                assert_eq!(manifest["string_heap_limit"], 512, "{case}");
                assert_eq!(manifest["array_heap_limit"], 1024, "{case}");

                if selectable_object {
                    let files = manifest["artifacts"].as_object().unwrap();

                    assert_eq!(files.contains_key("object"), native_ssa, "{case}");
                    for key in ["machine", "object_map", "origins"] {
                        assert!(!files.contains_key(key), "{case}: {key}");
                    }

                    if native_ssa {
                        let assembly = if annotate_origins { "ssa_assembly" } else { "plain_assembly" };
                        let name = if annotate_origins { "obj-origins" } else { "obj" };

                        assert_eq!(files["object"], "program.o", "{case}");
                        assert_eq!(manifest["object_assembly"], assembly, "{case}");
                        assert_eq!(manifest["artifact_inputs"]["object"], "ssa_lir", "{case}");
                        assert!(manifest["emissions"].as_array().unwrap().iter().any(|v| v == name), "{case}");
                    }
                }

                for (stage, actual, expected) in [
                    ("IR", &view.ir, &ir),
                    ("MIR", &view.mir, &mir),
                    ("SSA", &view.ssa, &ssa),
                    ("bytecode", &view.bytecode, &bytecode),
                    ("WAT", &view.wat, &wat),
                    ("C", &view.c, &c),
                    ("QBE", &view.qbe, &qbe),
                    ("LLVM", &view.llvm, expected_llvm),
                    ("LIR", &view.lir, &lir),
                    ("ASM", &view.direct_asm, &asm),
                ] {
                    assert!(!actual.is_empty() && actual == expected, "{case}: {stage}");
                }

                assert!(view.object.starts_with(&format!("Target: {triple}")), "{case}");
                assert_eq!(
                    view.object.contains("=== Origin Symbols ==="),
                    annotate_origins,
                    "{case}",
                );
            }
        }
    }
}

#[test]
fn execute_ir_runs_the_program() {
    if skip_if_unavailable() {
        return;
    }

    let request = ExecuteRequest {
        source: VALID.to_owned(),
        source_path: None,
        path: ExecutionPath::Ir,
        string_heap_limit: None,
        array_heap_limit: None,
    };

    let result = cerune_cli::execute(request).expect("execute should succeed");

    assert!(result.output.contains('3'), "{}", result.output);
}

#[test]
fn stopped_executions_show_prior_output_diagnostic_and_status() {
    if skip_if_unavailable() {
        return;
    }

    let source = r#"print("  開始  ");
print(false);
zero: i64 = 0;
print(1 / zero);
print("unreachable");"#;

    for path in [ExecutionPath::Ir, ExecutionPath::Mir, ExecutionPath::Ssa, ExecutionPath::Vm] {
        let request = ExecuteRequest {
            source: source.to_owned(),
            source_path: None,
            path,
            string_heap_limit: None,
            array_heap_limit: None,
        };

        let Err(report) = cerune_cli::execute(request) else {
            panic!("{path:?} should stop at the division");
        };

        let diagnostic = report
            .strip_prefix("[stdout]\n  開始  \nfalse\n[stderr]\ncerune: ")
            .expect("preserve output before the diagnostic");

        assert!(diagnostic.contains("at 4:7"), "{path:?}: {diagnostic}");
        assert!(!diagnostic.contains("unreachable"));
        assert!(diagnostic.ends_with("exit code: 1"), "{path:?}: {diagnostic}");
    }
}

#[test]
fn load_modules_reads_the_entry_source() {
    if skip_if_unavailable() {
        return;
    }

    let request = ModulesRequest {
        source: VALID.to_owned(),
        source_path: None,
    };

    let files = cerune_cli::load_modules(request).expect("load_modules should succeed");

    assert_eq!(files.len(), 1);

    assert!(files[0].text.contains("integer"));
}

#[test]
fn compare_produces_a_diff_or_a_match() {
    if skip_if_unavailable() {
        return;
    }

    let request = CompareRequest {
        source: VALID.to_owned(),
        source_path: None,
        kind: CompareKind::Lir,
        annotate_origins: false,
        native_ssa: false,
        string_heap_limit: None,
        array_heap_limit: None,
    };

    let diff = cerune_cli::compare(request).expect("compare should succeed");

    assert!(
        diff.contains("No differences") || diff.contains("--- "),
        "{diff}"
    );
}
