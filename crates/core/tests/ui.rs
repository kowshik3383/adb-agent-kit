use adb_agent_kit::{
    snapshot::{Diff, Snapshot},
    ui::{find_node, parse_hierarchy},
};
use serde_json::{json, Value};
use std::time::Instant;
fn fixture() -> Value {
    serde_json::from_str(include_str!("fixtures/ui.json")).unwrap()
}
#[test]
fn node_snapshots_and_diff_match() {
    let data = fixture();
    let parse = |key: &str| {
        let snap = Snapshot::parse(data[key]["xml"].as_str().unwrap(), "shell", Instant::now());
        let mut actual = json!(snap);
        actual.as_object_mut().unwrap().remove("ms");
        actual.as_object_mut().unwrap().remove("at");
        assert_eq!(actual, data[key]["snap"]);
        snap
    };
    let a = parse("a");
    let b = parse("b");
    let diff = Diff::between(&a, &b, 2);
    assert_eq!(json!(diff), data["diff"]);
    assert_eq!(diff.format(40), data["formatted"]);
    assert_eq!(Diff::between(&a, &a, 40).format(40), "screen: unchanged");
}
#[test]
fn entities_bounds_and_trailer() {
    let nodes = parse_hierarchy(
        r#"<node text="東京 > Café" content-desc="A &amp; B &#x1F680; &#10; &amp;lt;" bounds="[-2,0][1,1]"/><node/></hierarchy><node bounds="[0,0][1,1]"/>"#,
    );
    assert_eq!(nodes.len(), 1);
    let n = &nodes[0];
    assert_eq!(n.text, "東京 > Café");
    assert_eq!(n.desc, "A & B 🚀 \n &lt;");
    assert_eq!((n.cx, n.cy), (0, 1));
}
#[test]
fn selectors_precedence_and_replay_ambiguity() {
    let data = fixture();
    let snap = Snapshot::parse(data["a"]["xml"].as_str().unwrap(), "shell", Instant::now());
    let find = |sel: Value| find_node(&snap.items, &sel, false).unwrap().unwrap();
    for sel in [
        json!("Log 2 activities"),
        json!("activ"),
        json!({"id":"log_btn"}),
        json!({"textContains":"activities"}),
    ] {
        assert_eq!(find(sel).id, "com.demo:id/log_btn");
    }
    assert_eq!(find(json!("Log")).text, "Log");
    assert_eq!(find(json!({"text":"back"})).desc, "Back");
    assert!(find_node(&snap.items, &json!({"text":"activ"}), false)
        .unwrap()
        .is_none());
    assert!(find_node(&snap.items, &json!({}), false).is_err());
    assert!(find(json!("same")).enabled);
    assert!(!find(json!({"id":"row","index":1})).enabled);
    assert_eq!(
        find_node(&snap.items, &json!("same"), true)
            .unwrap_err()
            .code(),
        "AMBIGUOUS_SELECTOR"
    );
}
