use adb_agent_mcp::validate_tool_call;
use serde_json::{json, Value};

#[test]
fn mcp_rejects_invalid_calls_before_device_dispatch() {
    let invalid: Vec<(&str, Value)> = vec![
        ("act", Value::Null),
        ("act", json!({})),
        ("act", json!({"steps": []})),
        (
            "act",
            json!({"steps": [{"action": "back"}, {"action": "bad"}]}),
        ),
        ("act", json!({"steps": [{"action": "tap", "x": 10}]})),
        ("act", json!({"steps": [{"action": "tap", "ref": -1}]})),
        (
            "act",
            json!({"steps": [{"action": "wait_idle", "until": {"index": 1}}]}),
        ),
        (
            "act",
            json!({"steps": [{"action": "wait_idle", "until": {"text": "  "}}]}),
        ),
        (
            "act",
            json!({"steps": [{"action": "assert_text", "text": ""}]}),
        ),
        (
            "record",
            json!({"steps": [{"action": "type", "value": 2}], "path": "file"}),
        ),
        (
            "replay",
            json!({"recording": {"steps": [{"action": "clear"}]}}),
        ),
        (
            "replay",
            json!({"recording": {"steps": [{"action": "back"}]}, "path": "file"}),
        ),
        ("replay", json!({"path": "f", "vars": {"token": 2}})),
        ("snapshot", json!({"serial": 0})),
        ("screenshot", json!({"format": "svg"})),
        ("controls", json!({"animations": "false"})),
        ("unknown", json!({})),
    ];

    for (name, args) in invalid {
        assert!(
            validate_tool_call(name, &args).is_err(),
            "expected error for {name} with {args}"
        );
    }
}

#[test]
fn mcp_accepts_documented_calls_including_zero_unicode_and_vars() {
    let valid: Vec<(&str, Value)> = vec![
        ("snapshot", json!({})),
        (
            "act",
            json!({"steps": [{"action": "tap", "ref": 0, "until": {"text": "界", "index": 0}}, {"action": "key", "key": "enter"}]}),
        ),
        ("act", json!({"steps": [{"action": "tap", "x": 0, "y": 0}]})),
        (
            "replay",
            json!({"path": "trusted.json", "vars": {"input1": "value"}}),
        ),
        (
            "record",
            json!({"path": "trusted.json", "steps": [{"action": "type", "value": "東京"}]}),
        ),
        (
            "act",
            json!({"steps": [{"action": "assert_text", "textContains": "hi"}]}),
        ),
    ];

    for (name, args) in valid {
        assert!(
            validate_tool_call(name, &args).is_ok(),
            "expected ok for {name} with {args}"
        );
    }
}
