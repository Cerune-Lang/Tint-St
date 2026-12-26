use std::fs;

use crate::interface::{ExecuteRequest, ExecutionPath, ExecutionResult};

use super::process;

pub fn execute(request: ExecuteRequest) -> Result<ExecutionResult, String> {
    let heap = process::heap_arguments(request.string_heap_limit, request.array_heap_limit);

    let timestamp = process::timestamp();

    let source_path =
        process::write_temp_source(&request.source, request.source_path.as_deref(), timestamp)?;

    let result = (|| {
        process::run_cerune("check", &source_path, &[])?;

        let (command, mut args) = match request.path {
            ExecutionPath::Ir => ("run", vec![]),
            ExecutionPath::Mir => ("run-mir", vec![]),
            ExecutionPath::Ssa => ("run-mir", vec!["--ssa"]),
            ExecutionPath::Vm => ("run-vm", vec![]),
        };

        args.extend(heap.iter().map(String::as_str));

        let result = process::capture_cerune(command, &source_path, &args)?;

        if !result.status.success() {
            let status = match result.status.code() {
                Some(code) => format!("exit code: {code}"),
                None => result.status.to_string(),
            };

            return Err(failure_report(&result.stdout, &result.stderr, &status));
        }

        let output = String::from_utf8(result.stdout)
            .map_err(|error| format!("Cerune returned invalid UTF-8: {error}"))?;

        Ok(ExecutionResult { output })
    })();

    let _ = fs::remove_file(&source_path);

    result
}

// stdout と stderr は個別に取得できるので、各行の内容と改行を保ち、stdout から表示します。
fn failure_report(stdout: &[u8], stderr: &[u8], status: &str) -> String {
    let mut report = String::new();

    for (label, bytes) in [("[stdout]\n", stdout), ("[stderr]\n", stderr)] {
        if !bytes.is_empty() {
            report.push_str(label);
            report.push_str(&String::from_utf8_lossy(bytes));

            if !bytes.ends_with(b"\n") {
                report.push('\n');
            }
        }
    }

    report.push_str(status);

    report
}

#[cfg(test)]
mod tests {
    use super::failure_report;

    #[test]
    fn preserves_whitespace_and_separates_unterminated_streams() {
        assert_eq!(
            failure_report(b"a\0\r\n  ", b"stop", "exit code: 1"),
            "[stdout]\na\0\r\n  \n[stderr]\nstop\nexit code: 1"
        );
    }

    #[test]
    fn shows_status_even_when_streams_are_empty() {
        assert_eq!(failure_report(b"", b"", "signal: 9"), "signal: 9");
        assert_eq!(failure_report(b"", b"error\n", "failed"), "[stderr]\nerror\nfailed");
        assert_eq!(failure_report(b"ok\n", b"", "failed"), "[stdout]\nok\nfailed");
    }
}
