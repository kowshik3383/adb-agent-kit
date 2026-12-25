//! JSON and JUnit XML reporters for step and replay results.
use crate::privacy::public_result;
use serde_json::{json, Value};

fn escape_xml(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '&' => out.push_str("&amp;"),
            '<' => out.push_str("&lt;"),
            '>' => out.push_str("&gt;"),
            '"' => out.push_str("&quot;"),
            '\'' => out.push_str("&apos;"),
            _ => out.push(ch),
        }
    }
    out
}

pub fn to_json_report(result: &Value) -> String {
    let result = public_result(result);
    let results = result["results"].as_array().cloned().unwrap_or_default();
    let healed = result["healed"].as_array().cloned().unwrap_or_default();
    let passed = results
        .iter()
        .filter(|r| r["ok"].as_bool().unwrap_or(false))
        .count();
    let failed = results.len() - passed;
    let report = json!({
        "ok": result["ok"].as_bool().unwrap_or(false),
        "total": results.len(),
        "passed": passed,
        "failed": failed,
        "results": results,
        "healed": healed,
    });
    serde_json::to_string_pretty(&report).unwrap_or_else(|_| "{}".to_owned())
}

pub fn to_junit_xml(result: &Value, suite_name: Option<&str>) -> String {
    let suite_name = suite_name.unwrap_or("adb-agent-kit");
    let public = public_result(result);
    let results = public["results"].as_array().map_or(&[][..], Vec::as_slice);
    let failures = results
        .iter()
        .filter(|r| !r["ok"].as_bool().unwrap_or(false))
        .count();
    let total_ms: f64 = results
        .iter()
        .map(|r| r["ms"].as_f64().unwrap_or(0.0))
        .sum();
    let total_sec = format!("{:.3}", total_ms / 1000.0);

    let mut cases = Vec::with_capacity(results.len());
    for (i, r) in results.iter().enumerate() {
        let action = r["step"]["action"].as_str().unwrap_or("step");
        let name = format!("{}. {action}", i + 1);
        let time = format!("{:.3}", r["ms"].as_f64().unwrap_or(0.0) / 1000.0);
        if r["ok"].as_bool().unwrap_or(false) {
            cases.push(format!(
                "  <testcase classname=\"{}\" name=\"{}\" time=\"{}\"/>",
                escape_xml(suite_name),
                escape_xml(&name),
                time
            ));
        } else {
            let msg = escape_xml(r["error"].as_str().unwrap_or("step failed"));
            cases.push(format!(
                "  <testcase classname=\"{}\" name=\"{}\" time=\"{}\">\n    <failure message=\"{}\">{}</failure>\n  </testcase>",
                escape_xml(suite_name),
                escape_xml(&name),
                time,
                msg,
                msg
            ));
        }
    }

    format!(
        "<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<testsuite name=\"{}\" tests=\"{}\" failures=\"{}\" time=\"{}\">\n{}\n</testsuite>\n",
        escape_xml(suite_name),
        results.len(),
        failures,
        total_sec,
        cases.join("\n")
    )
}
