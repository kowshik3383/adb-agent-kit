use std::process::Command;

#[test]
fn help_exits_zero_and_prints_usage() {
    let bin = env!("CARGO_BIN_EXE_adb-agent");
    for flag in ["--help", "-h"] {
        let out = Command::new(bin).arg(flag).output().unwrap();
        assert!(out.status.success(), "expected exit 0 for {flag}");
        let stdout = String::from_utf8_lossy(&out.stdout);
        assert!(stdout.contains("Usage:"));
        assert!(stdout.contains("adb-agent run <flow.json>"));
    }

    let empty = Command::new(bin).output().unwrap();
    assert!(empty.status.success());
    assert!(String::from_utf8_lossy(&empty.stdout).contains("Usage:"));
}

#[test]
fn unknown_command_and_missing_flow_exit_two() {
    let bin = env!("CARGO_BIN_EXE_adb-agent");

    let unknown = Command::new(bin).arg("bogus").output().unwrap();
    assert_eq!(unknown.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&unknown.stderr).contains("Unknown command: bogus"));

    let missing_file = Command::new(bin).arg("run").output().unwrap();
    assert_eq!(missing_file.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&missing_file.stderr).contains("Usage: adb-agent run"));

    let flag_as_file = Command::new(bin).args(["run", "--json"]).output().unwrap();
    assert_eq!(flag_as_file.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&flag_as_file.stderr).contains("Usage: adb-agent run"));
}
