use adb_agent_kit::{
    ocr::{annotate, words_from_tsv},
    snapshot::Snapshot,
};
use std::time::Instant;
#[test]
fn isolated_estimates() {
    let mut snap = Snapshot::parse("<hierarchy></hierarchy>", "shell", Instant::now());
    let original = snap.clone();
    let line = "5\t1\t1\t1\t1\t1\t10\t20\t80\t40\t90\tContinue\n";
    let invalid = [
        line.replace("90", "40"),
        line.replace("90", "NaN"),
        line.replace("10", "99"),
        line.replace("10", "-1"),
        line.replace("10", "NaN"),
    ]
    .concat();
    assert!(words_from_tsv(&invalid, 120, 100).is_empty());
    assert_eq!(words_from_tsv(&line.repeat(83), 120, 100).len(), 80);
    annotate(&mut snap, line, 120, 100);
    assert!(snap.text.ends_with("\"Continue\" @50,40"));
    assert!(snap.items.is_empty());
    assert_eq!(snap.hash, original.hash);
    assert!(original.ocr.is_none());
}
