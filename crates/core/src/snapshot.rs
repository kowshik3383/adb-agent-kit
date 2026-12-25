use crate::ui::{parse_hierarchy, Node, Screen};
use serde::Serialize;
use sha1::{Digest, Sha1};
use std::{
    collections::{HashMap, HashSet},
    time::{Instant, SystemTime, UNIX_EPOCH},
};

#[derive(Debug, Clone, Serialize)]
pub struct Snapshot {
    pub items: Vec<Node>,
    pub screen: Screen,
    pub app: String,
    pub hash: String,
    pub text: String,
    pub ms: u128,
    pub via: &'static str,
    pub at: u128,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub diff: Option<Option<Diff>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub settled: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub ocr: Option<crate::ocr::Ocr>,
}
impl Snapshot {
    pub fn parse(xml: &str, via: &'static str, start: Instant) -> Self {
        let nodes = parse_hierarchy(xml);
        let screen = nodes
            .first()
            .map(|n| Screen {
                w: n.bounds.x2,
                h: n.bounds.y2,
            })
            .unwrap_or_default();
        let app = nodes
            .iter()
            .find(|n| !n.pkg.is_empty() && n.pkg != "com.android.systemui")
            .or_else(|| nodes.first())
            .map(|n| n.pkg.clone())
            .unwrap_or_default();
        let items: Vec<_> = nodes
            .into_iter()
            .filter(|n| n.interesting(screen))
            .enumerate()
            .map(|(i, mut n)| {
                n.reference = Some(i);
                n
            })
            .collect();
        let mut text = format!(
            "app: {}  screen: {}x{}",
            if app.is_empty() { "?" } else { &app },
            screen.w,
            screen.h
        );
        let mut hash = Sha1::new();
        for (i, n) in items.iter().enumerate() {
            if i > 0 {
                hash.update(b"\n");
            }
            hash.update(format!(
                "{}|{}|{}|{}|{},{}|{}",
                n.cls, n.text, n.desc, n.id, n.cx, n.cy, n.checked
            ));
            text.push('\n');
            text.push_str(&n.describe());
        }
        Self {
            items,
            screen,
            app,
            hash: format!("{:x}", hash.finalize()),
            text,
            ms: start.elapsed().as_millis(),
            via,
            at: SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap_or_default()
                .as_millis(),
            diff: None,
            settled: None,
            ocr: None,
        }
    }
}

#[derive(Clone, Debug, Serialize)]
pub struct Change {
    pub fields: Vec<&'static str>,
    pub before: String,
    pub after: String,
}
#[derive(Clone, Debug, Serialize)]
pub struct Counts {
    pub added: usize,
    pub removed: usize,
    pub changed: usize,
}
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Diff {
    pub added: Vec<String>,
    pub removed: Vec<String>,
    pub changed: Vec<Change>,
    pub counts: Counts,
    pub truncated: bool,
    pub prev_hash: String,
    pub hash: String,
    pub same: bool,
}
fn signature(n: &Node) -> String {
    let b = n.bounds;
    format!(
        "{}|{}|{}|{}|{},{},{},{}|{}",
        n.cls, n.id, n.text, n.desc, b.x1, b.y1, b.x2, b.y2, n.checked
    )
}
fn index(items: &[Node]) -> HashMap<&str, Option<&Node>> {
    let mut map = HashMap::new();
    for n in items.iter().filter(|n| !n.id.is_empty()) {
        map.entry(n.id.as_str())
            .and_modify(|v| *v = None)
            .or_insert(Some(n));
    }
    map
}
impl Diff {
    pub fn between(prev: &Snapshot, next: &Snapshot, limit: usize) -> Self {
        let old = index(&prev.items);
        let new = index(&next.items);
        let mut ids = HashSet::new();
        let mut changed = Vec::new();
        for n in &next.items {
            let Some(Some(was)) = old.get(n.id.as_str()) else {
                continue;
            };
            if !matches!(new.get(n.id.as_str()), Some(Some(_))) {
                continue;
            }
            let fields: Vec<_> = [
                (was.text != n.text, "text"),
                (was.desc != n.desc, "desc"),
                (was.checked != n.checked, "checked"),
                (was.bounds != n.bounds, "bounds"),
            ]
            .into_iter()
            .filter_map(|(yes, v)| yes.then_some(v))
            .collect();
            if !fields.is_empty() {
                ids.insert(&n.id);
                changed.push(Change {
                    fields,
                    before: was.describe(),
                    after: n.describe(),
                });
            }
        }
        let difference = |a: &Snapshot, b: &Snapshot| {
            let seen: HashSet<_> = b.items.iter().map(signature).collect();
            a.items
                .iter()
                .filter(|n| !ids.contains(&n.id) && !seen.contains(&signature(n)))
                .map(Node::describe)
                .collect::<Vec<_>>()
        };
        let mut added = difference(next, prev);
        let mut removed = difference(prev, next);
        let counts = Counts {
            added: added.len(),
            removed: removed.len(),
            changed: changed.len(),
        };
        let truncated = counts.added.max(counts.removed).max(counts.changed) > limit;
        added.truncate(limit);
        removed.truncate(limit);
        changed.truncate(limit);
        Self {
            added,
            removed,
            changed,
            counts,
            truncated,
            prev_hash: prev.hash.clone(),
            hash: next.hash.clone(),
            same: prev.hash == next.hash,
        }
    }
    pub fn format(&self, limit: usize) -> String {
        if self.same {
            return "screen: unchanged".into();
        }
        let c = &self.counts;
        let mut lines = vec![format!(
            "screen: +{} -{} ~{}",
            c.added, c.removed, c.changed
        )];
        for (sign, values) in [("+", &self.added), ("-", &self.removed)] {
            lines.extend(values.iter().take(limit).map(|s| format!("{sign} {s}")));
        }
        for c in self.changed.iter().take(limit) {
            lines.push(format!(
                "~ [{}] {} -> @{}",
                c.fields.join(","),
                c.before,
                c.after.rsplit('@').next().unwrap_or_default()
            ));
        }
        if self.truncated {
            lines.push("… diff truncated".into());
        }
        lines.join("\n")
    }
}
