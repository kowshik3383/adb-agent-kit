use super::{invalid, Device, Result};
use crate::protocol::AdbError;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::{sync::LazyLock, time::Duration};
use tokio::time::sleep;

#[derive(Debug, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Controls {
    pub animations: Option<bool>,
    pub stay_awake: Option<bool>,
    #[serde(default)]
    pub wake: bool,
    #[serde(default)]
    pub unlock: bool,
    pub orientation: Option<String>,
    pub immersive: Option<bool>,
}
fn identifier(s: &str, what: &str) -> Result<()> {
    if s.is_empty()
        || !s
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_'))
    {
        return Err(invalid(&format!("invalid {what}: {}", json!(s))));
    }
    Ok(())
}

impl Device {
    pub async fn launch(&mut self, pkg: &str) -> Result<Value> {
        identifier(pkg, "package")?;
        static FAILURE: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"\bError\b|Exception").unwrap());
        if !self.launch_cache.contains_key(pkg) {
            let cmd=format!("cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER {pkg}");
            if let Ok(out) = self.run(&cmd, Duration::from_secs(5)).await {
                let text = String::from_utf8_lossy(&out.stdout);
                let component = text.trim().lines().next_back().unwrap_or_default();
                if component.contains('/')
                    && component
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b"._/$".contains(&b))
                {
                    self.launch_cache
                        .insert(pkg.to_owned(), component.to_owned());
                }
            }
        }
        let mut started = false;
        if let Some(component) = self.launch_cache.get(pkg) {
            let cmd = format!("am start -W -n '{component}'");
            match self.run(&cmd, Duration::from_secs(15)).await {
                Ok(out) => {
                    started = !FAILURE
                        .is_match(&String::from_utf8_lossy(&[out.stdout, out.stderr].concat()))
                }
                Err(e) => {
                    self.launch_cache.remove(pkg);
                    // An interrupted activity start may already have launched the app.
                    return Err(e);
                }
            }
            if !started {
                self.launch_cache.remove(pkg);
            }
        }
        if !started {
            let cmd = format!("monkey -p {pkg} -c android.intent.category.LAUNCHER 1");
            let out = self.run(&cmd, Duration::from_secs(15)).await?;
            if !String::from_utf8_lossy(&out.stdout).contains("Events injected: 1") {
                return Err(AdbError::Protocol(format!("could not launch {pkg}")).into());
            }
        }
        sleep(Duration::from_millis(100)).await;
        let snap = self
            .wait_idle(Duration::from_millis(300), Duration::from_secs(4), None)
            .await?;
        Ok(json!({"launched":pkg,"settled":snap.settled}))
    }
    pub async fn open_url(&mut self, url: &str) -> Result<Value> {
        static SCHEME: LazyLock<Regex> =
            LazyLock::new(|| Regex::new(r"^[a-zA-Z][a-zA-Z0-9+.-]*:").unwrap());
        if !SCHEME.is_match(url) || url.contains(['\n', '\r', '\0']) {
            return Err(invalid("invalid URL"));
        }
        let escaped = url.replace('\'', "'\\''");
        self.run_ok(
            &format!("am start -a android.intent.action.VIEW -d '{escaped}'"),
            "open_url",
        )
        .await?;
        Ok(json!({"opened":url}))
    }
    pub async fn clear(&mut self, pkg: &str, force: bool) -> Result<Value> {
        identifier(pkg, "package")?;
        if !force
            && matches!(
                pkg,
                "android" | "com.android.systemui" | "com.android.providers.settings"
            )
        {
            return Err(invalid(&format!(
                "refusing to clear protected system package {pkg} without {{ force: true }}"
            )));
        }
        let result = self
            .run(&format!("pm clear {pkg}"), Duration::from_secs(15))
            .await?;
        if !String::from_utf8_lossy(&result.stdout).contains("Success") {
            return Err(AdbError::Protocol(format!("pm clear {pkg} failed")).into());
        }
        Ok(json!({"cleared":pkg}))
    }
    async fn permission(&mut self, action: &str, pkg: &str, perm: &str) -> Result<()> {
        identifier(pkg, "package")?;
        identifier(perm, "permission")?;
        self.run_ok(&format!("pm {action} {pkg} {perm}"), action)
            .await?;
        Ok(())
    }
    pub async fn grant(&mut self, pkg: &str, perm: &str) -> Result<Value> {
        self.permission("grant", pkg, perm).await?;
        Ok(json!({"granted":perm}))
    }
    pub async fn revoke(&mut self, pkg: &str, perm: &str) -> Result<Value> {
        self.permission("revoke", pkg, perm).await?;
        Ok(json!({"revoked":perm}))
    }
    pub async fn animations(&mut self, off: bool) -> Result<Value> {
        let scale = u8::from(!off);
        let cmd = [
            "window_animation_scale",
            "transition_animation_scale",
            "animator_duration_scale",
        ]
        .map(|k| format!("settings put global {k} {scale}"))
        .join("; ");
        self.run_ok(&cmd, "animations").await?;
        Ok(json!({"animations":if off{"off"}else{"on"}}))
    }
    pub async fn stay_awake(&mut self, on: bool) -> Result<Value> {
        self.run_ok(&format!("svc power stayon {on}"), "stay_awake")
            .await?;
        Ok(json!({"stayAwake":on}))
    }
    pub async fn wake(&mut self) -> Result<Value> {
        self.run_ok("input keyevent 224", "wake").await?;
        Ok(json!({"awake":true}))
    }
    pub async fn unlock(&mut self) -> Result<Value> {
        self.run_ok("wm dismiss-keyguard", "unlock").await?;
        sleep(Duration::from_millis(150)).await;
        Ok(json!({"unlocked":true}))
    }
    pub async fn orientation(&mut self, mode: &str) -> Result<Value> {
        let r = match mode {
            "landscape" => 1,
            "portrait" => 0,
            _ => return Err(invalid("orientation must be portrait or landscape")),
        };
        self.run_ok(&format!("settings put system accelerometer_rotation 0; settings put system user_rotation {r}"),"orientation").await?;
        Ok(json!({"orientation":mode}))
    }
    pub async fn immersive(&mut self, on: bool) -> Result<Value> {
        let value = if on { "immersive.full=*" } else { "null" };
        self.run_ok(
            &format!("settings put global policy_control {value}"),
            "immersive",
        )
        .await?;
        Ok(json!({"immersive":on}))
    }
    pub async fn controls(&mut self, options: Controls) -> Result<Value> {
        let mut result = json!({});
        if let Some(off) = options.animations {
            result["animations"] = self.animations(off).await?["animations"].take();
        }
        if let Some(on) = options.stay_awake {
            self.stay_awake(on).await?;
            result["stayAwake"] = json!(on);
        }
        if options.wake {
            self.wake().await?;
            result["wake"] = json!(true);
        }
        if options.unlock {
            self.unlock().await?;
            result["unlock"] = json!(true);
        }
        if let Some(mode) = options.orientation {
            self.orientation(&mode).await?;
            result["orientation"] = json!(mode);
        }
        if let Some(on) = options.immersive {
            self.immersive(on).await?;
            result["immersive"] = json!(on);
        }
        Ok(result)
    }
}
