use std::fs;
use std::path::Path;
use std::process::Command;
use std::sync::OnceLock;

use crate::interface::{Observation, ObserveRequest, Target};

use super::object::{describe_object, run_cerune_object};
use super::process;
use super::toolchain::{run_clang_asm, run_qbe_asm};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
enum Outputs {
    Individual,
    Combined,
    SelectableObject,
}

fn advertised_outputs(help: &str) -> Outputs {
    let mut lines = help.lines().map(str::trim);
    let observe = lines.find(|line| line.starts_with("cerune observe "));

    if !observe.is_some_and(|line| line.contains("--emit <name>")) {
        return Outputs::Individual;
    }

    let names = lines.next()
        .and_then(|line| line.strip_prefix("--emit:"))
        .unwrap_or_default();

    let has = |name: &str| names.split(|c: char| c == ',' || c.is_ascii_whitespace())
        .any(|token| token == name);

    if has("obj") && has("obj-origins") {
        Outputs::SelectableObject
    } else {
        Outputs::Combined
    }
}

fn supported_outputs() -> Result<Outputs, String> {
    static SUPPORT: OnceLock<Outputs> = OnceLock::new();

    if let Some(&value) = SUPPORT.get() {
        return Ok(value);
    }

    // Both the released CLI and the development CLI can report the same version.
    let output = Command::new("cerune").arg("--help").output()
        .map_err(|error| format!("failed to start Cerune: {error}"))?;

    if !output.status.success() {
        return Err("failed to read Cerune help".to_owned());
    }

    let supported = advertised_outputs(&String::from_utf8_lossy(&output.stdout));

    Ok(*SUPPORT.get_or_init(|| supported))
}

// The SSA panels always request --ssa. In the Native panels the user can
// independently select pre-SSA instructions and whether to show origins.
struct Plan {
    outputs: Outputs,
    native_ssa: bool,
    origins: bool,
}

impl Plan {
    fn assembly_file(&self) -> Option<&'static str> {
        match (self.outputs, self.native_ssa, self.origins) {
            (Outputs::Individual, _, _) | (_, false, false) => None,
            (_, true, true) => Some("program.ssa.origins.s"),
            (_, true, false) => Some("program.s"),
            (_, false, true) => Some("program.origins.s"),
        }
    }

    // The bundle produces program.o from its final (SSA) instruction stream.
    fn object_options(&self) -> &'static [&'static str] {
        match (self.outputs, self.native_ssa, self.origins) {
            (Outputs::SelectableObject, true, true) => &["--emit", "obj-origins"],
            (Outputs::SelectableObject, true, false) => &["--emit", "obj"],
            (Outputs::Combined, true, true) => &["--object"],
            _ => &[],
        }
    }

    fn options(&self) -> Vec<&'static str> {
        let mut args = vec!["--ssa", "--lir"];

        if self.outputs != Outputs::Individual {
            for name in ["c", "llvm", "qbe", "wat", "bytecode"] {
                args.extend(["--emit", name]);
            }

            if self.assembly_file() == Some("program.s") {
                args.extend(["--emit", "asm"]);
            }

            args.extend_from_slice(self.object_options());
        }

        args
    }
}

pub fn observe(request: ObserveRequest) -> Result<Observation, String> {
    let plan = Plan {
        outputs: supported_outputs()?,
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
        if plan.outputs != Outputs::Individual {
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

    let object = if !plan.object_options().is_empty() {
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
    use super::{advertised_outputs, Outputs, Plan};

    #[test]
    fn detects_emissions_only_for_observe_and_checks_both_object_names() {
        let usage = "  cerune observe <file> [--emit <name>]... --target <triple>";

        assert_eq!(
            advertised_outputs("cerune observe <file> [--ssa]\ncerune other --emit <name>"),
            Outputs::Individual,
        );
        assert_eq!(advertised_outputs(usage), Outputs::Combined);

        for names in [
            "asm", "obj", "obj-origins", "obj, obj-origins-extra",
            "asm\ncerune other --emit <name>\n--emit: obj, obj-origins",
        ] {
            let help = format!("{usage}\n  --emit: {names}");

            assert_eq!(advertised_outputs(&help), Outputs::Combined, "{names}");
        }

        let help = format!("{usage}\r\n  --emit: bytecode, c, llvm, qbe, wat, asm, obj, obj-origins (repeat for distinct outputs)\r\n");

        assert_eq!(advertised_outputs(&help), Outputs::SelectableObject);
    }

    #[test]
    fn native_panels_use_only_the_matching_assembly_and_object() {
        for (native_ssa, origins, file) in [
            (false, false, None),
            (false, true, Some("program.origins.s")),
            (true, false, Some("program.s")),
            (true, true, Some("program.ssa.origins.s")),
        ] {
            for outputs in [Outputs::Combined, Outputs::SelectableObject] {
                let plan = Plan { outputs, native_ssa, origins };
                let args = plan.options();
                let emits = |name: &str| args.windows(2).any(|pair| pair == ["--emit", name]);
                let compact = native_ssa && outputs == Outputs::SelectableObject;
                let full = native_ssa && origins && outputs == Outputs::Combined;

                assert_eq!(plan.assembly_file(), file);
                assert_eq!(emits("asm"), native_ssa && !origins);
                assert_eq!(emits("obj"), compact && !origins);
                assert_eq!(emits("obj-origins"), compact && origins);
                assert_eq!(args.contains(&"--object"), full);
                assert_eq!(!plan.object_options().is_empty(), compact || full);

                for name in ["c", "llvm", "qbe", "wat", "bytecode"] {
                    assert!(emits(name));
                }
            }

            let legacy = Plan { outputs: Outputs::Individual, native_ssa, origins };

            assert_eq!(legacy.options(), ["--ssa", "--lir"]);
            assert!(legacy.assembly_file().is_none());
            assert!(legacy.object_options().is_empty());
        }
    }
}
