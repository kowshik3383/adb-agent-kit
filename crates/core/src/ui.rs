//! Android accessibility XML and user-visible selector semantics.
use regex::{Captures, Regex};
use serde::Serialize;
use serde_json::{json, Value};
use std::{collections::HashMap, sync::LazyLock};
use thiserror::Error;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Bounds {
    pub x1: i32,
    pub y1: i32,
    pub x2: i32,
    pub y2: i32,
}
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Node {
    pub text: String,
    pub desc: String,
    pub id: String,
    pub cls: String,
    pub pkg: String,
    pub clickable: bool,
    pub enabled: bool,
    pub scrollable: bool,
    pub checkable: bool,
    pub checked: bool,
    pub focused: bool,
    pub bounds: Bounds,
    pub cx: i32,
    pub cy: i32,
    #[serde(rename = "ref", skip_serializing_if = "Option::is_none")]
    pub reference: Option<usize>,
}
#[derive(Clone, Copy, Debug, Default, Serialize)]
pub struct Screen {
    pub w: i32,
    pub h: i32,
}

fn decode(s: &str) -> String {
    static ENTITY: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r"(?i)&(amp|lt|gt|quot|apos|#[0-9]+|#x[0-9a-f]+);").unwrap());
    if !s.contains('&') {
        return s.into();
    }
    ENTITY
        .replace_all(s, |m: &Captures<'_>| {
            let key = m[1].to_ascii_lowercase();
            let ch = match key.as_str() {
                "amp" => '&',
                "lt" => '<',
                "gt" => '>',
                "quot" => '"',
                "apos" => '\'',
                _ => {
                    let v = if let Some(hex) = key.strip_prefix("#x") {
                        u32::from_str_radix(hex, 16)
                    } else {
                        key[1..].parse()
                    };
                    v.ok()
                        .and_then(char::from_u32)
                        .unwrap_or(char::REPLACEMENT_CHARACTER)
                }
            };
            ch.to_string()
        })
        .into_owned()
}

pub fn parse_hierarchy(xml: &str) -> Vec<Node> {
    static TAG: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"<node\b((?:[^>"]|"[^"]*")*)>"#).unwrap());
    static ATTR: LazyLock<Regex> =
        LazyLock::new(|| Regex::new(r#"([a-zA-Z0-9_:.-]+)="([^"]*)""#).unwrap());
    static BOX: LazyLock<Regex> = LazyLock::new(|| {
        Regex::new(r"\[(-?[0-9]+),(-?[0-9]+)\]\[(-?[0-9]+),(-?[0-9]+)\]").unwrap()
    });
    let body = xml.split("</hierarchy>").next().unwrap_or_default();
    TAG.captures_iter(body)
        .filter_map(|tag| {
            let attrs: HashMap<_, _> = ATTR
                .captures_iter(&tag[1])
                .map(|m| {
                    let (_, [k, v]) = m.extract();
                    (k, v)
                })
                .collect();
            let get = |k: &str| attrs.get(k).copied().unwrap_or("");
            let b = BOX.captures(get("bounds"))?;
            let bounds = Bounds {
                x1: b[1].parse().ok()?,
                y1: b[2].parse().ok()?,
                x2: b[3].parse().ok()?,
                y2: b[4].parse().ok()?,
            };
            let mid = |a: i32, b: i32| ((i64::from(a) + i64::from(b) + 1).div_euclid(2)) as i32;
            Some(Node {
                text: decode(get("text")),
                desc: decode(get("content-desc")),
                id: decode(get("resource-id")),
                cls: decode(get("class")),
                pkg: decode(get("package")),
                clickable: get("clickable") == "true",
                enabled: get("enabled") != "false",
                scrollable: get("scrollable") == "true",
                checkable: get("checkable") == "true",
                checked: get("checked") == "true",
                focused: get("focused") == "true",
                bounds,
                cx: mid(bounds.x1, bounds.x2),
                cy: mid(bounds.y1, bounds.y2),
                reference: None,
            })
        })
        .collect()
}

pub fn role(cls: &str) -> String {
    let last = cls.rsplit('.').next().unwrap_or_default();
    match last {
        "Button" | "ImageButton" => "button",
        "EditText" => "input",
        "TextView" => "text",
        "ImageView" => "image",
        "CheckBox" => "checkbox",
        "Switch" | "SwitchCompat" => "switch",
        "RadioButton" => "radio",
        "ScrollView" => "scroll",
        "RecyclerView" | "ListView" => "list",
        "Spinner" => "dropdown",
        "ToggleButton" => "toggle",
        "WebView" => "web",
        "" | "View" => "view",
        _ => return last.strip_suffix("View").unwrap_or(last).to_lowercase(),
    }
    .into()
}

fn quoted_label(label: &str) -> String {
    let units: Vec<_> = label.encode_utf16().take(61).collect();
    if units.len() <= 60 {
        return json!(label).to_string();
    }
    // JSON.stringify escapes an unpaired high surrogate at a UTF-16 slice boundary.
    let mut prefix = String::new();
    for c in char::decode_utf16(units[..59].iter().copied()) {
        match c {
            Ok(c) => prefix.push(c),
            Err(e) => {
                let mut s = json!(prefix).to_string();
                s.pop();
                return format!("{s}\\u{:04x}…\"", e.unpaired_surrogate());
            }
        }
    }
    prefix.push('…');
    json!(prefix).to_string()
}
impl Node {
    pub fn interesting(&self, s: Screen) -> bool {
        let b = self.bounds;
        ((b.x2 > b.x1 && b.y2 > b.y1) || (b.x2 < b.x1 && b.y2 < b.y1))
            && (0..=s.w).contains(&self.cx)
            && (0..=s.h).contains(&self.cy)
            && (!self.text.is_empty()
                || !self.desc.is_empty()
                || self.clickable
                || self.scrollable
                || self.checkable)
    }
    pub fn describe(&self) -> String {
        let mut line = format!(
            "[{}] {}",
            self.reference
                .map_or_else(|| "undefined".into(), |r| r.to_string()),
            role(&self.cls)
        );
        let label = if self.text.is_empty() {
            &self.desc
        } else {
            &self.text
        };
        if !label.is_empty() {
            line.push(' ');
            line.push_str(&quoted_label(label));
        }
        if let Some(id) = self.id.rsplit('/').next().filter(|s| !s.is_empty()) {
            line.push_str(" #");
            line.push_str(id);
        }
        let flags: Vec<_> = [
            (self.clickable, "tap"),
            (self.scrollable, "scroll"),
            (self.checked, "checked"),
            (!self.enabled, "disabled"),
            (self.focused, "focused"),
        ]
        .into_iter()
        .filter_map(|(yes, name)| yes.then_some(name))
        .collect();
        if !flags.is_empty() {
            line.push_str(&format!(" {{{}}}", flags.join(",")));
        }
        format!("{line} @{},{}", self.cx, self.cy)
    }
}

#[derive(Debug, Error)]
pub enum SelectorError {
    #[error("empty selector: give text, textContains, id, desc, ref or x/y")]
    Empty,
    #[error("invalid selector")]
    Invalid,
    #[error(
        "ambiguous selector {selector}: {count} matches ({sample}). Add index or use a unique id."
    )]
    Ambiguous {
        selector: Box<Value>,
        count: usize,
        sample: String,
        matches: Vec<Value>,
    },
    #[error("ref {reference} is stale or not in the last snapshot (items: {count}); take a new snapshot or use text/id")]
    Stale { reference: Value, count: usize },
}
impl SelectorError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::Ambiguous { .. } => "AMBIGUOUS_SELECTOR",
            Self::Stale { .. } => "STALE_REF",
            _ => "INVALID_SELECTOR",
        }
    }
}
fn norm(s: &str) -> String {
    s.trim().to_lowercase()
}
pub fn find_matches<'a>(items: &'a [Node], sel: &Value) -> Result<Vec<&'a Node>, SelectorError> {
    let loose = sel.is_string();
    if !loose
        && !["text", "textContains", "id", "desc", "ref", "x", "y"]
            .iter()
            .any(|k| !sel[*k].is_null())
    {
        return Err(SelectorError::Empty);
    }
    let field = |k: &str| {
        if sel[k].is_null() {
            Ok("")
        } else {
            sel[k].as_str().ok_or(SelectorError::Invalid)
        }
    };
    let id = field("id")?;
    let desc = field("desc")?;
    let contains = field("textContains")?;
    let text = sel.as_str().unwrap_or(field("text")?);
    let exact = |n: &Node| norm(&n.text) == norm(text) || norm(&n.desc) == norm(text);
    let has = |n: &Node, s: &str| norm(&format!("{} {}", n.text, n.desc)).contains(&norm(s));
    let mut found: Vec<_> = items
        .iter()
        .filter(|n| {
            (id.is_empty() || n.id == id || n.id.ends_with(&format!("/{id}")))
                && (desc.is_empty() || norm(&n.desc) == norm(desc))
                && (contains.is_empty() || has(n, contains))
        })
        .collect();
    if !text.is_empty() {
        let fallback = loose && !found.iter().any(|n| exact(n));
        found.retain(|n| if fallback { has(n, text) } else { exact(n) });
    }
    found.sort_by_key(|n| !n.enabled);
    Ok(found)
}
pub fn find_node<'a>(
    items: &'a [Node],
    sel: &Value,
    unique: bool,
) -> Result<Option<&'a Node>, SelectorError> {
    let found = find_matches(items, sel)?;
    if unique && sel["index"].is_null() && found.len() > 1 {
        let sample = found
            .iter()
            .take(5)
            .map(|n| n.describe())
            .collect::<Vec<_>>()
            .join("; ");
        let matches = found
            .iter()
            .take(5)
            .map(|n| json!({"text":n.text,"id":n.id,"desc":n.desc,"at":{"x":n.cx,"y":n.cy}}))
            .collect();
        return Err(SelectorError::Ambiguous {
            selector: Box::new(sel.clone()),
            count: found.len(),
            sample,
            matches,
        });
    }
    let index = if sel["index"].is_null() {
        0
    } else {
        sel["index"].as_u64().ok_or(SelectorError::Invalid)?
    };
    Ok(found
        .get(usize::try_from(index).map_err(|_| SelectorError::Invalid)?)
        .copied())
}
