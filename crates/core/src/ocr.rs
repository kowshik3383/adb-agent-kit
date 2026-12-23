//! Local OCR is supplementary evidence. It never creates selector references.
use crate::snapshot::Snapshot;
use serde::Serialize;
use std::{io, process::Stdio, time::Duration};
use tokio::{
    io::{AsyncRead, AsyncReadExt, AsyncWriteExt},
    process::Command,
    time::timeout,
};
#[derive(Clone, Debug, Serialize)]
pub struct Word {
    pub text: String,
    pub confidence: f64,
    pub x: u32,
    pub y: u32,
}
#[derive(Clone, Debug, Serialize)]
pub struct Ocr {
    pub width: u32,
    pub height: u32,
    pub words: Vec<Word>,
}

async fn bounded(stream: impl AsyncRead + Unpin) -> io::Result<Vec<u8>> {
    let mut buf = Vec::new();
    stream.take(1_048_577).read_to_end(&mut buf).await?;
    if buf.len() > 1_048_576 {
        return Err(io::Error::other("OCR output too large"));
    }
    Ok(buf)
}
pub async fn recognize(png: &[u8]) -> Result<String, String> {
    let mut child = Command::new("tesseract")
        .args(["stdin", "stdout", "--psm", "11", "tsv"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .map_err(|e| {
            if e.kind() == io::ErrorKind::NotFound {
                "install Tesseract with English language data or disable OCR"
            } else {
                "local OCR failed"
            }
        })?;
    let mut input = child.stdin.take().unwrap();
    let output = child.stdout.take().unwrap();
    let errors = child.stderr.take().unwrap();
    let write = async move {
        input.write_all(png).await?;
        input.shutdown().await
    };
    let process = async { tokio::try_join!(write, bounded(output), bounded(errors), child.wait()) };
    match timeout(Duration::from_secs(15), process).await {
        Ok(Ok((_, stdout, _, status))) if status.success() => {
            Ok(String::from_utf8_lossy(&stdout).into_owned())
        }
        _ => Err("local OCR failed".into()),
    }
}
pub fn words_from_tsv(tsv: &str, width: u32, height: u32) -> Vec<Word> {
    tsv.lines()
        .filter_map(|line| {
            let f: Vec<_> = line.split('\t').collect();
            if f.len() != 12 || f[0] != "5" {
                return None;
            }
            let [x, y, w, h] = [6, 7, 8, 9].map(|i| f[i].parse::<u32>().ok());
            let (x, y, w, h) = (x?, y?, w?, h?);
            let confidence = f[10].parse::<f64>().ok()?;
            let label = f[11].trim();
            if label.is_empty()
                || !(60.0..=100.0).contains(&confidence)
                || w == 0
                || h == 0
                || x.checked_add(w)? > width
                || y.checked_add(h)? > height
            {
                return None;
            }
            let mut remaining = 120;
            let text = label
                .chars()
                .take_while(|ch| {
                    if ch.len_utf16() > remaining {
                        return false;
                    }
                    remaining -= ch.len_utf16();
                    true
                })
                .collect();
            Some(Word {
                text,
                confidence,
                x: x + w / 2,
                y: y + h / 2,
            })
        })
        .take(80)
        .collect()
}
pub fn annotate(snap: &mut Snapshot, tsv: &str, width: u32, height: u32) {
    let words = words_from_tsv(tsv, width, height);
    snap.text
        .push_str("\n[OCR estimates in screenshot pixels, verify before tapping]\n");
    if words.is_empty() {
        snap.text.push_str("No confident words");
    } else {
        snap.text.push_str(
            &words
                .iter()
                .map(|w| format!("{} @{},{}", serde_json::json!(w.text), w.x, w.y))
                .collect::<Vec<_>>()
                .join("\n"),
        );
    }
    snap.ocr = Some(Ocr {
        width,
        height,
        words,
    });
}
