use adb_agent_kit::metrics::{percentile, summarize, Metrics};
use serde_json::json;
use std::collections::BTreeMap;

#[test]
fn percentile_and_summarize_match_node_contract() {
    assert_eq!(percentile(&[], 50.0), None);
    let vals = vec![10.0, 40.0, 20.0, 30.0, 50.0];
    assert_eq!(percentile(&vals, 50.0), Some(30.0));
    assert_eq!(percentile(&vals, 95.0), Some(50.0));

    let mut samples = BTreeMap::new();
    samples.insert("tap".to_owned(), vec![12.34, 25.67, 18.11]);
    samples.insert("empty".to_owned(), vec![]);
    let summary = summarize(&samples);
    assert!(!summary.contains_key("empty"));
    let tap = &summary["tap"];
    assert_eq!(tap.n, 3);
    assert_eq!(tap.min, 12.3);
    assert_eq!(tap.p50, 18.1);
    assert_eq!(tap.p95, 25.7);
    assert_eq!(tap.max, 25.7);
}

#[test]
fn metrics_records_events_and_writes_trace_file() {
    let dir = std::env::temp_dir().join(format!("adbk-metrics-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let trace_path = dir.join("trace.jsonl");

    let mut metrics = Metrics::new(Some(trace_path.clone()));
    let ev = metrics.record("snapshot", 14.26, Some(&json!({"via": "server"})));
    assert_eq!(ev["op"], "snapshot");
    assert_eq!(ev["ms"], 14.3);
    assert_eq!(ev["via"], "server");
    assert_eq!(metrics.events().len(), 1);
    assert_eq!(metrics.summary()["snapshot"].n, 1);

    let line = std::fs::read_to_string(&trace_path).unwrap();
    assert!(line.contains("\"op\":\"snapshot\""));

    metrics.reset();
    assert!(metrics.events().is_empty());
    assert!(metrics.summary().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}
