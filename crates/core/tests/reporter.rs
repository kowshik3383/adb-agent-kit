use adb_agent_kit::reporter::{to_json_report, to_junit_xml};
use serde_json::{json, Value};

#[test]
fn to_json_report_and_to_junit_xml_format_pass_and_failure_results() {
    let result = json!({
        "ok": false,
        "results": [
            { "step": { "action": "tap" }, "ok": true, "ms": 120 },
            { "step": { "action": "assert_text" }, "ok": false, "ms": 50, "error": "missing <Login> & \"Retry\"" }
        ]
    });

    let parsed: Value = serde_json::from_str(&to_json_report(&result)).unwrap();
    assert_eq!(parsed["ok"], false);
    assert_eq!(parsed["total"], 2);
    assert_eq!(parsed["passed"], 1);
    assert_eq!(parsed["failed"], 1);

    let xml = to_junit_xml(&result, Some("smoke"));
    assert!(xml.contains("<testsuite name=\"smoke\" tests=\"2\" failures=\"1\" time=\"0.170\">"));
    assert!(xml.contains("<failure message=\"missing &lt;Login&gt; &amp; &quot;Retry&quot;\">"));
}

#[test]
fn reporters_redact_private_type_flows() {
    let result = json!({
        "ok": false,
        "results": [
            { "step": { "action": "type", "text": "super-secret-password" }, "ok": true, "ms": 30 },
            { "step": { "action": "assert_text" }, "ok": false, "ms": 20, "code": "ELEMENT_NOT_FOUND", "error": "super-secret-password missing" }
        ]
    });
    let json_str = to_json_report(&result);
    assert!(!json_str.contains("super-secret-password"));
    let xml = to_junit_xml(&result, None);
    assert!(!xml.contains("super-secret-password"));
}
