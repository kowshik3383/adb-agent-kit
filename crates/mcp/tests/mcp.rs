use serde_json::{json, Value};
use std::{
    io::Write,
    process::{Command, Stdio},
};

fn run_mcp(lines: &[Value], envs: &[(&str, &str)]) -> Vec<Value> {
    let bin = env!("CARGO_BIN_EXE_adb-agent-mcp");
    let mut cmd = Command::new(bin);
    cmd.stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());
    for (k, v) in envs {
        cmd.env(k, v);
    }
    let mut child = cmd.spawn().unwrap();
    {
        let stdin = child.stdin.as_mut().unwrap();
        for line in lines {
            writeln!(stdin, "{line}").unwrap();
        }
    }
    let output = child.wait_with_output().unwrap();
    assert!(output.status.success(), "adb-agent-mcp failed");
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter(|l| !l.trim().is_empty())
        .map(|l| serde_json::from_str(l).unwrap())
        .collect()
}

#[test]
fn initialize_list_tools_preflight_and_unknown_method() {
    let responses = run_mcp(
        &[
            json!({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t", "version": "0"}}}),
            json!({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json!({"jsonrpc": "2.0", "id": 2, "method": "tools/list"}),
            json!({"jsonrpc": "2.0", "id": 3, "method": "tools/call", "params": {"name": "act", "arguments": {"steps": [{"action": "back"}, {"action": "type", "value": {"private": "do not echo"}}]}}}),
            json!({"jsonrpc": "2.0", "id": 4, "method": "screenshot", "params": {}}),
            json!({"jsonrpc": "2.0", "id": 5, "method": "tools/call", "params": {"name": "screenshot", "arguments": {"path": "private.png"}}}),
            json!({"jsonrpc": "2.0", "id": 6, "method": "nope"}),
        ],
        &[("ADBK_DISABLE_FILE_PATHS", "1")],
    );

    assert_eq!(responses.len(), 6);
    assert_eq!(
        responses[0]["result"]["serverInfo"]["name"],
        "adb-agent-kit"
    );

    let tools = responses[1]["result"]["tools"].as_array().unwrap();
    let names: Vec<&str> = tools.iter().map(|t| t["name"].as_str().unwrap()).collect();
    assert_eq!(
        names,
        [
            "list_devices",
            "snapshot",
            "act",
            "screenshot",
            "device_info",
            "controls",
            "record",
            "replay"
        ]
    );
    let replay = tools.iter().find(|t| t["name"] == "replay").unwrap();
    assert_eq!(
        replay["inputSchema"]["properties"]["allowCoordinates"]["type"],
        "boolean"
    );

    assert_eq!(responses[2]["result"]["isError"], true);
    let err_text = responses[2]["result"]["content"][0]["text"]
        .as_str()
        .unwrap();
    assert!(!err_text.contains("do not echo"));

    assert_eq!(responses[3]["error"]["code"], -32601);

    assert_eq!(responses[4]["result"]["isError"], true);
    assert!(responses[4]["result"]["content"][0]["text"]
        .as_str()
        .unwrap()
        .contains("File paths disabled by host"));

    assert_eq!(responses[5]["error"]["code"], -32601);
}

#[test]
fn observation_only_hides_and_denies_mutating_tools() {
    let blocked = ["act", "controls", "record", "replay", "screenshot"];
    let mut requests = vec![json!({"jsonrpc": "2.0", "id": 0, "method": "tools/list"})];
    for (i, name) in blocked.iter().enumerate() {
        requests.push(json!({
            "jsonrpc": "2.0",
            "id": i + 1,
            "method": "tools/call",
            "params": { "name": name, "arguments": {} }
        }));
    }

    let responses = run_mcp(&requests, &[("ADBK_OBSERVE_ONLY", "1")]);
    assert_eq!(responses.len(), 6);

    let mut names: Vec<&str> = responses[0]["result"]["tools"]
        .as_array()
        .unwrap()
        .iter()
        .map(|t| t["name"].as_str().unwrap())
        .collect();
    names.sort();
    assert_eq!(names, ["device_info", "list_devices", "snapshot"]);

    for resp in &responses[1..] {
        assert_eq!(resp["result"]["isError"], true);
        assert!(resp["result"]["content"][0]["text"]
            .as_str()
            .unwrap()
            .contains("Observation-only"));
    }
}
