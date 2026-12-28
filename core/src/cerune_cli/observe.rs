use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;

use crate::interface::{Observation, ObserveRequest, Target};

use super::object::{describe_object, run_cerune_object};
use super::process;
use super::toolchain::{run_clang_asm, run_qbe_asm};

fn advertises_emissions(help: &str) -> bool {
    help.lines().any(|line| {
        line.trim_start().starts_with("cerune observe ") && line.contains("--emit <name>")
    })
}

fn supports_emissions() -> Result<bool, String> {
    static SUPPORT: OnceLock<bool> = OnceLock::new();

    if let Some(&value) = SUPPORT.get() {
        return Ok(value);
    }

    // Both the released CLI and the development CLI can report the same version.
    let output = Command::new("cerune").arg("--help").output()
        .map_err(|error| format!("failed to start Cerune: {error}"))?;

    if !output.status.success() {
        return Err("failed to read Cerune help".to_owned());
    }

    let supported = advertises_emissions(&String::from_utf8_lossy(&output.stdout));

    Ok(*SUPPORT.get_or_init(|| supported))
}

// The SSA panels always request --ssa. In the Native panels the user can
// independently select pre-SSA instructions and whether to show origins.
struct Plan {
    combined: bool,
    native_ssa: bool,
    origins: bool,
}

impl Plan {
    fn assembly_file(&self) -> Option<&'static str> {
        match (self.combined, self.native_ssa, self.origins) {
            (true, true, true) => Some("program.ssa.origins.s"),
            (true, true, false) => Some("program.s"),
            (true, false, true) => Some("program.origins.s"),
            _ => None,
        }
    }

    fn includes_object(&self) -> bool {
        self.combined && self.native_ssa && self.origins
    }

    fn options(&self) -> Vec<&'static str> {
        let mut args = vec!["--ssa", "--lir"];

        if self.combined {
            for name in ["c", "llvm", "qbe", "wat", "bytecode"] {
                args.extend(["--emit", name]);
            }

            if self.assembly_file() == Some("program.s") {
                args.extend(["--emit", "asm"]);
            }

            if self.includes_object() {
                args.push("--object");
            }
        }

        args
    }
}

pub fn observe(request: ObserveRequest) -> Result<Observation, String> {
    let plan = Plan {
        combined: supports_emissions()?,
        native_ssa: request.native_ssa,
        origins: request.annotate_origins,
    };

    let heap = process::heap_arguments(request.string_heap_limit, request.array_heap_limit);

    let timestamp = process::timestamp();

    let source_path =
        process::write_temp_source(&request.source, request.source_path.as_deref(), timestamp)?;

    let directory = std::env::temp_dir().join(format!(
        "tint-observe-{}-{timestamp}",
        std::process::id(),
    ));

    let directory_text = directory.to_string_lossy();

    let mut args = plan.options();

    args.extend(["--target", request.target.as_str(), "-o", &directory_text]);

    let result = process::run_cerune_with_heap("observe", &source_path, &args, &heap)
        .and_then(|_| {
            let result = read_observation(
                &directory, &source_path, request.target, &plan, timestamp, &heap,
            );

            // Only clean the directory the successful observe call created.
            let _ = fs::remove_dir_all(&directory);

            result
        });

    let _ = fs::remove_file(&source_path);

    result
}

fn read_observation(
    directory: &Path,
    source_path: &Path,
    target: Target,
    plan: &Plan,
    timestamp: u128,
    heap: &[String],
) -> Result<Observation, String> {
    let target_name = target.as_str();

    let read = |name: &str| fs::read_to_string(directory.join(name))
        .map_err(|error| format!("failed to read {name}: {error}"));

    let generated = |name: &str, command: &str, flags: &[&str]| {
        if plan.combined {
            read(name)
        } else {
            process::run_cerune_with_heap(command, source_path, flags, heap)
        }
    };

    let target_args = ["--target", target_name];

    let c = generated("program.c", "emit-c", &target_args)?;

    let llvm = if plan.origins {
        generated("program.origins.ll", "emit-llvm", &["--target", target_name, "--annotate-origins"])?
    } else {
        generated("program.ll", "emit-llvm", &target_args)?
    };

    let wat = generated("program.wat", "emit-wat", &[])?;

    let qbe = generated("program.qbe.ssa", "emit-qbe", &target_args)?;

    let bytecode = generated("program.cebc", "emit-bytecode", &[])?;

    let direct_asm = if let Some(file) = plan.assembly_file() {
        read(file)?
    } else {
        let mut flags = target_args.to_vec();

        if plan.native_ssa {
            flags.push("--ssa");
        }

        if plan.origins {
            flags.push("--annotate-origins");
        }

        process::run_cerune_with_heap("emit-asm", source_path, &flags, heap)?
    };

    let object = if plan.includes_object() {
        let bytes = fs::read(directory.join("program.o"))
            .map_err(|error| format!("failed to read program.o: {error}"))?;

        describe_object(&bytes, target_name)?
    } else {
        run_cerune_object(source_path, target, plan.origins, plan.native_ssa, timestamp, heap)?
    };

    let c_asm = run_clang_asm(&c, "c", "c", timestamp, target_name)
        .unwrap_or_else(|error| format!("C ASM unavailable:\n{error}"));

    let llvm_asm = run_clang_asm(&llvm, "ll", "llvm", timestamp, target_name)
        .unwrap_or_else(|error| format!("LLVM ASM unavailable:\n{error}"));

    let qbe_asm = run_qbe_asm(&qbe, timestamp, target)
        .unwrap_or_else(|error| format!("QBE ASM unavailable:\n{error}"));

    Ok(Observation {
        sources: read("sources.json")?,
        ir: read("program.ceir")?,
        mir: read("program.mir.txt")?,
        ssa: read("program.ssa.txt")?,
        ssa_map: read("program.ssa-map.txt")?,
        ssa_lowered: read("program.ssa-lowered.mir.txt")?,
        ssa_lowered_map: read("program.ssa-lowered-map.txt")?,
        lir: read(if plan.native_ssa { "program.ssa.lir.txt" } else { "program.lir.txt" })?,
        manifest: read("manifest.json")?,
        c,
        c_asm,
        llvm,
        llvm_asm,
        wat,
        qbe,
        qbe_asm,
        direct_asm,
        object,
        bytecode,
    })
}

#[cfg(test)]
mod tests {
    use super::{advertises_emissions, Plan};

    #[test]
    fn detects_the_observe_option_only_on_its_own_usage_line() {
        assert!(advertises_emissions("  cerune observe <file> [--emit <name>]... --target <triple>"));
        assert!(!advertises_emissions("cerune observe <file> [--ssa]\ncerune other --emit <name>"));
    }

    #[test]
    fn native_panels_use_only_the_matching_assembly_and_object() {
        for (native_ssa, origins, file, object) in [
            (false, false, None, false),
            (false, true, Some("program.origins.s"), false),
            (true, false, Some("program.s"), false),
            (true, true, Some("program.ssa.origins.s"), true),
        ] {
            let plan = Plan { combined: true, native_ssa, origins };
            let args = plan.options();

            assert_eq!(plan.assembly_file(), file);
            assert_eq!(args.contains(&"--object"), object);
            assert_eq!(args.contains(&"asm"), native_ssa && !origins);

            for name in ["c", "llvm", "qbe", "wat", "bytecode"] {
                assert!(args.windows(2).any(|pair| pair == ["--emit", name]));
            }

            let legacy = Plan { combined: false, ..plan };

            assert_eq!(legacy.options(), ["--ssa", "--lir"]);
            assert!(legacy.assembly_file().is_none());
            assert!(!legacy.includes_object());
        }
    }
}
