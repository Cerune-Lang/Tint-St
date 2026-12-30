use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Target {
    WindowsX64,
    LinuxX64,
}

impl Target {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "x86_64-pc-windows-msvc" => Ok(Self::WindowsX64),

            "x86_64-unknown-linux-gnu" => Ok(Self::LinuxX64),

            _ => Err(format!("unsupported target: {value}")),
        }
    }

    pub fn as_str(self) -> &'static str {
        match self {
            Self::WindowsX64 => "x86_64-pc-windows-msvc",

            Self::LinuxX64 => "x86_64-unknown-linux-gnu",
        }
    }

    pub fn object_extension(self) -> &'static str {
        match self {
            Self::WindowsX64 => "obj",
            Self::LinuxX64 => "o",
        }
    }

    pub fn qbe_target(self) -> &'static str {
        match self {
            Self::WindowsX64 => "amd64_win",
            Self::LinuxX64 => "amd64_sysv",
        }
    }
}

pub struct ObserveRequest {
    pub source: String,
    pub source_path: Option<String>,
    pub target: Target,
    pub annotate_origins: bool,
    pub native_ssa: bool,
    pub string_heap_limit: Option<u64>,
    pub array_heap_limit: Option<u64>,
}

pub fn parse_heap_limit(value: Option<String>, flag: &str) -> Result<Option<u64>, String> {
    let Some(text) = value else {
        return Ok(None);
    };

    let text = text.trim();

    if text.is_empty() {
        return Ok(None);
    }

    if !text.bytes().all(|byte| byte.is_ascii_digit()) {
        return Err(format!(
            "{flag} expects a decimal byte count from 0 to 9223372036854775807"
        ));
    }

    let parsed: u64 = text
        .parse()
        .map_err(|_| format!("{flag} expects a decimal byte count from 0 to 9223372036854775807"))?;

    if parsed > i64::MAX as u64 {
        return Err(format!(
            "{flag} expects a decimal byte count from 0 to 9223372036854775807"
        ));
    }

    Ok(Some(parsed))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Observation {
    pub sources: String,
    pub ir: String,
    pub mir: String,
    pub ssa: String,

    pub ssa_map: String,
    pub ssa_lowered: String,
    pub ssa_lowered_map: String,
    pub manifest: String,

    pub c: String,
    pub c_asm: String,

    pub llvm: String,
    pub llvm_asm: String,

    pub wat: String,

    pub qbe: String,
    pub qbe_asm: String,

    pub lir: String,

    pub direct_asm: String,
    pub object: String,

    pub bytecode: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diagnostic {
    pub line: u32,
    pub column: u32,
    pub message: String,
    pub severity: String,
}

pub struct CheckRequest {
    pub source: String,
    pub source_path: Option<String>,
}

pub struct ModulesRequest {
    pub source: String,
    pub source_path: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ModuleFile {
    pub id: u32,
    pub name: String,
    pub text: String,
    #[serde(skip_deserializing, skip_serializing_if = "Vec::is_empty")]
    pub type_aliases: Vec<TypeAlias>,
}

#[derive(Deserialize, Serialize)]
pub struct SourceSpan {
    pub file: u32,
    pub start: u32,
    pub end: u32,
}

#[derive(Deserialize, Serialize)]
pub struct TypeAlias {
    pub name: String,
    pub public: bool,
    pub definition: SourceSpan,
    pub target: SourceSpan,
    pub uses: Vec<SourceSpan>,
}

#[derive(Deserialize)]
pub struct SourcesBundle {
    #[serde(default)]
    pub files: Vec<ModuleFile>,
    #[serde(default)]
    pub type_aliases: Vec<TypeAlias>,
}

impl SourcesBundle {
    // Keep the existing file array on both HTTP and desktop. Only the
    // declaring file gets metadata, even for uses in other modules.
    pub fn into_files(mut self) -> Vec<ModuleFile> {
        let mut by_id: std::collections::HashMap<_, _> =
            self.files.iter_mut().map(|file| (file.id, file)).collect();
        for alias in self.type_aliases {
            if let Some(owner) = by_id.get_mut(&alias.definition.file) {
                owner.type_aliases.push(alias);
            }
        }
        self.files
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ExecutionPath {
    Ir,
    Mir,
    Ssa,
    Vm,
}

impl ExecutionPath {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "ir" => Ok(Self::Ir),
            "mir" => Ok(Self::Mir),
            "ssa" => Ok(Self::Ssa),
            "vm" => Ok(Self::Vm),

            _ => Err(format!("unsupported execution path: {value}")),
        }
    }
}

pub struct ExecuteRequest {
    pub source: String,
    pub source_path: Option<String>,
    pub path: ExecutionPath,
    pub string_heap_limit: Option<u64>,
    pub array_heap_limit: Option<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CompareKind {
    Lir,
    DirectAsm,
    Object,
    Llvm,
    LlvmAsm,
    Qbe,
    QbeAsm,
    CAsm,
}

impl CompareKind {
    pub fn parse(value: &str) -> Result<Self, String> {
        match value {
            "lir" => Ok(Self::Lir),
            "directAsm" => Ok(Self::DirectAsm),
            "object" => Ok(Self::Object),
            "llvm" => Ok(Self::Llvm),
            "llvmAsm" => Ok(Self::LlvmAsm),
            "qbe" => Ok(Self::Qbe),
            "qbeAsm" => Ok(Self::QbeAsm),
            "cAsm" => Ok(Self::CAsm),

            _ => Err(format!("unsupported comparison kind: {value}")),
        }
    }
}

pub struct CompareRequest {
    pub source: String,
    pub source_path: Option<String>,
    pub kind: CompareKind,
    pub annotate_origins: bool,
    pub native_ssa: bool,
    pub string_heap_limit: Option<u64>,
    pub array_heap_limit: Option<u64>,
}

#[derive(Serialize)]
pub struct ExecutionResult {
    pub output: String,
}

#[cfg(test)]
mod tests {
    use super::{
        parse_heap_limit, CompareKind, ExecutionPath, SourcesBundle, Target,
    };

    #[test]
    fn parses_heap_limits() {
        assert_eq!(parse_heap_limit(None, "--flag").unwrap(), None);

        assert_eq!(parse_heap_limit(Some("   ".to_owned()), "--flag").unwrap(), None);

        assert_eq!(
            parse_heap_limit(Some("1024".to_owned()), "--flag").unwrap(),
            Some(1024)
        );

        assert!(parse_heap_limit(Some("1.5".to_owned()), "--flag").is_err());

        assert!(parse_heap_limit(Some("-1".to_owned()), "--flag").is_err());

        assert!(parse_heap_limit(Some("abc".to_owned()), "--flag").is_err());
    }

    #[test]
    fn parses_targets() {
        assert_eq!(
            Target::parse("x86_64-pc-windows-msvc").unwrap(),
            Target::WindowsX64
        );

        assert_eq!(
            Target::parse("x86_64-unknown-linux-gnu").unwrap(),
            Target::LinuxX64
        );

        assert!(Target::parse("wasm32-unknown-unknown").is_err());
    }

    #[test]
    fn parses_execution_paths_and_comparisons() {
        assert_eq!(ExecutionPath::parse("ssa").unwrap(), ExecutionPath::Ssa);

        assert!(ExecutionPath::parse("jvm").is_err());

        assert_eq!(CompareKind::parse("qbeAsm").unwrap(), CompareKind::QbeAsm);

        assert_eq!(CompareKind::parse("object").unwrap(), CompareKind::Object);

        assert!(CompareKind::parse("unknown").is_err());
    }

    #[test]
    fn deserializes_sources_bundle() {
        let json = r#"{"schema":"cerune-sources-v1","files":[{"id":1,"name":"main.ceru","text":"integer: i64 = 1;"}]}"#;

        let bundle: SourcesBundle = serde_json::from_str(json).unwrap();

        assert_eq!(bundle.files.len(), 1);

        assert_eq!(bundle.files[0].id, 1);

        assert_eq!(bundle.files[0].name, "main.ceru");

        assert!(bundle.files[0].text.contains("integer"));
        let files = serde_json::to_value(bundle.into_files()).unwrap();
        assert!(files[0].get("typeAliases").is_none());
    }

    #[test]
    fn source_aliases_follow_the_declaring_file_and_keep_cross_file_uses() {
        let entry = serde_json::json!({"id": 1, "name": "main.ceru", "text": "v: lib::G = 1;"});
        let alias = serde_json::json!({
            "name": "G", "public": true,
            "definition": {"file": 7, "start": 9, "end": 10},
            "target": {"file": 7, "start": 13, "end": 16},
            "uses": [{"file": 1, "start": 3, "end": 9}]
        });
        let bundle: SourcesBundle = serde_json::from_value(serde_json::json!({
            "files": [entry, {"id": 7, "name": "lib.ceru", "text": "pub type G = i64;"}],
            "type_aliases": [alias]
        }))
        .unwrap();
        let files = serde_json::to_value(bundle.into_files()).unwrap();
        assert_eq!(files[0], entry);
        assert_eq!(files[1]["typeAliases"][0], alias);
    }

    #[test]
    fn sources_bundle_defaults_to_empty() {
        let bundle: SourcesBundle = serde_json::from_str("{}").unwrap();

        assert!(bundle.files.is_empty());
    }
}
