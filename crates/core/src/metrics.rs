//! Tiny latency recorder used by benchmarks and the MCP trace.
use crate::privacy::append_trace;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, VecDeque},
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

const MAX_EVENTS: usize = 5000;

fn round1(value: f64) -> f64 {
    (value * 10.0).round() / 10.0
}

pub fn percentile(values: &[f64], p: f64) -> Option<f64> {
    if values.is_empty() {
        return None;
    }
    let mut sorted = values.to_vec();
    sorted.sort_by(f64::total_cmp);
    let rank = ((p / 100.0) * (sorted.len() as f64)).ceil() as isize - 1;
    let idx = rank.clamp(0, (sorted.len() - 1) as isize) as usize;
    Some(sorted[idx])
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OpSummary {
    pub n: usize,
    pub min: f64,
    pub p50: f64,
    pub p95: f64,
    pub max: f64,
}

pub fn summarize(samples: &BTreeMap<String, Vec<f64>>) -> BTreeMap<String, OpSummary> {
    let mut out = BTreeMap::new();
    for (op, values) in samples {
        if values.is_empty() {
            continue;
        }
        let min = values.iter().copied().fold(f64::INFINITY, f64::min);
        let max = values.iter().copied().fold(f64::NEG_INFINITY, f64::max);
        let p50 = percentile(values, 50.0).unwrap_or(min);
        let p95 = percentile(values, 95.0).unwrap_or(max);
        out.insert(
            op.clone(),
            OpSummary {
                n: values.len(),
                min: round1(min),
                p50: round1(p50),
                p95: round1(p95),
                max: round1(max),
            },
        );
    }
    out
}

#[derive(Debug, Default)]
pub struct Metrics {
    samples: BTreeMap<String, Vec<f64>>,
    events: VecDeque<Value>,
    trace: Option<PathBuf>,
}

impl Metrics {
    pub fn from_env() -> Self {
        let trace = std::env::var_os("ADBK_TRACE")
            .filter(|s| !s.is_empty())
            .map(PathBuf::from);
        Self::new(trace)
    }

    pub fn new(trace: Option<PathBuf>) -> Self {
        Self {
            samples: BTreeMap::new(),
            events: VecDeque::new(),
            trace,
        }
    }

    pub fn record(&mut self, op: &str, ms: f64, meta: Option<&Value>) -> Value {
        self.samples.entry(op.to_owned()).or_default().push(ms);
        let at = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as u64;
        let mut event = json!({
            "at": at,
            "op": op,
            "ms": round1(ms),
        });
        if let (Some(obj), Some(Value::Object(extra))) = (event.as_object_mut(), meta) {
            for (k, v) in extra {
                obj.insert(k.clone(), v.clone());
            }
        }
        self.events.push_back(event.clone());
        if self.events.len() > MAX_EVENTS {
            self.events.pop_front();
        }
        if let Some(path) = &self.trace {
            let _ = append_trace(path, &event);
        }
        event
    }

    pub fn summary(&self) -> BTreeMap<String, OpSummary> {
        summarize(&self.samples)
    }

    pub fn events(&self) -> &VecDeque<Value> {
        &self.events
    }

    pub fn reset(&mut self) {
        self.samples.clear();
        self.events.clear();
    }
}
