use adb_agent_kit::steps::STEP_ACTIONS;
use serde_json::{json, Value};

const DEST_KEYS: [&str; 4] = ["text", "textContains", "id", "desc"];

fn nonblank_str(v: &Value) -> bool {
    v.as_str().is_some_and(|s| !s.trim().is_empty())
}

fn nonneg_int(v: &Value) -> bool {
    v.as_u64().is_some()
}

fn nonneg_num(v: &Value) -> bool {
    v.as_f64().is_some_and(|n| n.is_finite() && n >= 0.0)
}

fn valid_destination(v: &Value, field: &str) -> Result<(), String> {
    if nonblank_str(v) {
        return Ok(());
    }
    let Some(obj) = v.as_object() else {
        return Err(format!("invalid {field}"));
    };
    let mut has_dest = false;
    for (k, val) in obj {
        if k == "index" {
            if !nonneg_int(val) {
                return Err(format!("invalid {field}.index"));
            }
        } else if DEST_KEYS.contains(&k.as_str()) {
            if !nonblank_str(val) {
                return Err(format!("invalid {field}.{k}"));
            }
            has_dest = true;
        } else {
            return Err(format!("invalid {field}"));
        }
    }
    if has_dest {
        Ok(())
    } else {
        Err(format!("invalid {field}"))
    }
}

fn steps_schema() -> Value {
    let dest = json!({
        "description": "tap or wait_idle: require this destination before reporting a stable screen.",
        "anyOf": [
            { "type": "string", "pattern": "\\S" },
            {
                "type": "object",
                "additionalProperties": false,
                "properties": {
                    "text": { "type": "string", "pattern": "\\S" },
                    "textContains": { "type": "string", "pattern": "\\S" },
                    "id": { "type": "string", "pattern": "\\S" },
                    "desc": { "type": "string", "pattern": "\\S" },
                    "index": { "type": "integer", "minimum": 0 }
                },
                "anyOf": [
                    { "required": ["text"] },
                    { "required": ["textContains"] },
                    { "required": ["id"] },
                    { "required": ["desc"] }
                ]
            }
        ]
    });
    json!({
        "type": "array",
        "minItems": 1,
        "items": {
            "type": "object",
            "properties": {
                "action": { "type": "string", "enum": STEP_ACTIONS },
                "text": { "type": "string", "description": "Exact visible text or content-description (case-insensitive)." },
                "textContains": { "type": "string" },
                "id": { "type": "string", "description": "resource-id or its short name" },
                "desc": { "type": "string" },
                "ref": { "type": "integer", "minimum": 0 },
                "x": { "type": "number", "minimum": 0 },
                "y": { "type": "number", "minimum": 0 },
                "index": { "type": "integer", "minimum": 0, "description": "Pick the nth match" },
                "value": { "type": "string", "description": "type: text to enter" },
                "into": { "description": "type: selector (string text or object) of the field to focus first" },
                "submit": { "type": "boolean" },
                "key": { "type": "string", "description": "back, home, enter, tab, delete, search, menu, recents, ..." },
                "direction": { "type": "string", "enum": ["up", "down", "left", "right"] },
                "amount": { "type": "number" },
                "x1": { "type": "number", "minimum": 0 },
                "y1": { "type": "number", "minimum": 0 },
                "x2": { "type": "number", "minimum": 0 },
                "y2": { "type": "number", "minimum": 0 },
                "ms": { "type": "number", "minimum": 0 },
                "package": { "type": "string" },
                "permission": { "type": "string", "description": "e.g. android.permission.CAMERA" },
                "url": { "type": "string" },
                "gone": { "type": "boolean", "description": "wait_for: wait until the element disappears" },
                "timeoutMs": { "type": "number", "minimum": 0 },
                "stableMs": { "type": "number", "minimum": 0 },
                "off": { "type": "boolean" },
                "until": dest,
                "settleTimeout": { "type": "number", "minimum": 0 },
                "settle": { "type": "boolean", "description": "tap/type: set false to skip waiting for the UI to settle" },
                "format": { "type": "string", "enum": ["png", "jpeg"], "description": "screenshot: output format" },
                "maxWidth": { "type": "number", "minimum": 0 },
                "quality": { "type": "number", "minimum": 0 },
                "path": { "type": "string", "pattern": "\\S", "description": "Local file path." },
                "animations": { "type": "boolean" },
                "stayAwake": { "type": "boolean" },
                "wake": { "type": "boolean" },
                "unlock": { "type": "boolean" },
                "orientation": { "type": "string", "enum": ["portrait", "landscape"] },
                "immersive": { "type": "boolean" }
            },
            "required": ["action"]
        }
    })
}

pub fn all_tools() -> Vec<Value> {
    let serial_prop = json!({
        "type": "string",
        "pattern": "\\S",
        "description": "Device serial. Optional if exactly one device is connected."
    });
    let path_prop = json!({
        "type": "string",
        "pattern": "\\S",
        "description": "Local file path."
    });
    let steps = steps_schema();

    vec![
        json!({
            "name": "list_devices",
            "description": "List Android devices/emulators visible to the ADB server.",
            "inputSchema": { "type": "object", "properties": {} }
        }),
        json!({
            "name": "snapshot",
            "description": "Read the current screen as compact text: one line per visible element with [ref], role, label, #id, flags and tap coordinates. Set diff:true to also get added/removed/changed elements since the previous snapshot. Cheap; use instead of screenshots.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "ocr": { "type": "boolean", "description": "Request local OCR only for an unlabeled screen. Requires host ADBK_OCR=1 and Tesseract." },
                    "diff": { "type": "boolean", "description": "Include a change summary vs. the previous snapshot." }
                }
            }
        }),
        json!({
            "name": "act",
            "description": "Run one or more UI steps in order, like a human tester, and get the resulting screen + change summary back in the same call. Batch steps to save round trips. Every tap/launch/type auto-waits for the UI to settle. Stops at the first failure and returns the screen at that moment. Prefer text/id selectors; use ref only with the latest snapshot.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "steps": steps
                },
                "required": ["steps"]
            }
        }),
        json!({
            "name": "screenshot",
            "description": "Take a screenshot. PNG by default; use format:\"jpeg\", maxWidth:360, quality:70 for a small image. Use only when the text snapshot is ambiguous (images, colours, layout).",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "format": { "type": "string", "enum": ["png", "jpeg"] },
                    "maxWidth": { "type": "number", "minimum": 0 },
                    "quality": { "type": "number", "minimum": 0 },
                    "path": path_prop
                }
            }
        }),
        json!({
            "name": "device_info",
            "description": "Model, Android version, screen size, and which fast backend (on-device server vs. shell) is active.",
            "inputSchema": {
                "type": "object",
                "properties": { "serial": serial_prop }
            }
        }),
        json!({
            "name": "controls",
            "description": "Set test conditions before a scenario: animations off, stay awake, wake/unlock, orientation, immersive mode.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "animations": { "type": "boolean" },
                    "stayAwake": { "type": "boolean" },
                    "wake": { "type": "boolean" },
                    "unlock": { "type": "boolean" },
                    "orientation": { "type": "string", "enum": ["portrait", "landscape"] },
                    "immersive": { "type": "boolean" }
                }
            }
        }),
        json!({
            "name": "record",
            "description": "Run steps once and save them with stable targets (id/text/desc + screen coordinates) to a JSON file. Use replay later to self-heal when the layout changes.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "path": { "type": "string", "pattern": "\\S", "description": "Where to save the recording (required)." },
                    "steps": steps
                },
                "required": ["path", "steps"]
            }
        }),
        json!({
            "name": "replay",
            "description": "Replay a recording. Heals unique id/text/desc targets and reports every healing action. Ambiguous selectors are never executed: replay tries a unique saved target and fails if none exists. Scaled-coordinate fallback is disabled unless allowCoordinates:true.",
            "inputSchema": {
                "type": "object",
                "properties": {
                    "serial": serial_prop,
                    "vars": { "type": "object", "additionalProperties": { "type": "string" } },
                    "path": path_prop,
                    "recording": { "type": "object", "description": "Inline recording (alternative to path)." },
                    "heal": { "type": "boolean" },
                    "allowCoordinates": { "type": "boolean", "description": "Opt in to scaled-coordinate fallback when no unique selector is found. Off by default for safety." },
                    "stopOnError": { "type": "boolean" }
                }
            }
        }),
    ]
}

fn validate_steps(steps_val: &Value, field_prefix: &str) -> Result<(), String> {
    let Some(steps) = steps_val.as_array() else {
        return Err(format!("invalid {field_prefix}"));
    };
    if steps.is_empty() {
        return Err(format!("invalid {field_prefix}"));
    }
    for (i, step) in steps.iter().enumerate() {
        let field = format!("{field_prefix}[{i}]");
        let Some(obj) = step.as_object() else {
            return Err(format!("invalid {field}"));
        };
        let Some(action) = obj.get("action").and_then(Value::as_str) else {
            return Err(format!("missing {field}.action"));
        };
        if !STEP_ACTIONS.contains(&action) {
            return Err(format!("invalid {field}.action"));
        }

        for (k, v) in obj {
            match k.as_str() {
                "text" | "textContains" | "id" | "desc" | "value" | "key" | "package"
                | "permission" | "url" => {
                    if !v.is_string() {
                        return Err(format!("invalid {field}.{k}"));
                    }
                }
                "path" => {
                    if !nonblank_str(v) {
                        return Err(format!("invalid {field}.path"));
                    }
                }
                "ref" | "index" => {
                    if !nonneg_int(v) {
                        return Err(format!("invalid {field}.{k}"));
                    }
                }
                "x" | "y" | "x1" | "y1" | "x2" | "y2" | "ms" | "timeoutMs" | "stableMs"
                | "settleTimeout" | "maxWidth" | "quality" => {
                    if !nonneg_num(v) {
                        return Err(format!("invalid {field}.{k}"));
                    }
                }
                "amount" => {
                    if !v.as_f64().is_some_and(f64::is_finite) {
                        return Err(format!("invalid {field}.amount"));
                    }
                }
                "submit" | "gone" | "off" | "settle" | "animations" | "stayAwake" | "wake"
                | "unlock" | "immersive" => {
                    if !v.is_boolean() {
                        return Err(format!("invalid {field}.{k}"));
                    }
                }
                "direction" => {
                    if !v
                        .as_str()
                        .is_some_and(|s| matches!(s, "up" | "down" | "left" | "right"))
                    {
                        return Err(format!("invalid {field}.direction"));
                    }
                }
                "format" => {
                    if !v.as_str().is_some_and(|s| matches!(s, "png" | "jpeg")) {
                        return Err(format!("invalid {field}.format"));
                    }
                }
                "orientation" => {
                    if !v
                        .as_str()
                        .is_some_and(|s| matches!(s, "portrait" | "landscape"))
                    {
                        return Err(format!("invalid {field}.orientation"));
                    }
                }
                "until" => valid_destination(v, &format!("{field}.until"))?,
                _ => {}
            }
        }

        let required: &[&str] = match action {
            "type" => &["value"],
            "swipe" => &["x1", "y1", "x2", "y2"],
            "key" => &["key"],
            "launch" | "clear" => &["package"],
            "grant" | "revoke" => &["package", "permission"],
            "open_url" => &["url"],
            _ => &[],
        };
        for req in required {
            if !obj.contains_key(*req) {
                return Err(format!("missing {field}.{req}"));
            }
        }

        if action == "assert_text"
            && !obj.get("text").is_some_and(nonblank_str)
            && !obj.get("textContains").is_some_and(nonblank_str)
        {
            return Err(format!("missing {field} assertion text"));
        }

        if matches!(action, "tap" | "double_tap" | "long_press" | "wait_for") {
            let has_locator = DEST_KEYS
                .iter()
                .any(|k| obj.get(*k).is_some_and(nonblank_str));
            let has_point = obj.get("x").is_some_and(|v| !v.is_null())
                && obj.get("y").is_some_and(|v| !v.is_null());
            let has_ref = obj.get("ref").is_some_and(|v| !v.is_null());
            if !has_locator && (action == "wait_for" || (!has_point && !has_ref)) {
                return Err(format!("missing {field} selector"));
            }
        }
    }
    Ok(())
}

pub fn validate_tool_call(name: &str, args: &Value) -> Result<(), String> {
    let valid_names = [
        "list_devices",
        "snapshot",
        "act",
        "screenshot",
        "device_info",
        "controls",
        "record",
        "replay",
    ];
    if !valid_names.contains(&name) {
        return Err("unknown tool".into());
    }
    let Some(obj) = args.as_object() else {
        return Err("invalid arguments".into());
    };
    if let Some(serial) = obj.get("serial") {
        if !nonblank_str(serial) {
            return Err("invalid arguments.serial".into());
        }
    }

    match name {
        "list_devices" | "device_info" => Ok(()),
        "snapshot" => {
            if let Some(ocr) = obj.get("ocr") {
                if !ocr.is_boolean() {
                    return Err("invalid arguments.ocr".into());
                }
            }
            if let Some(diff) = obj.get("diff") {
                if !diff.is_boolean() {
                    return Err("invalid arguments.diff".into());
                }
            }
            Ok(())
        }
        "act" => {
            let Some(steps) = obj.get("steps") else {
                return Err("missing arguments.steps".into());
            };
            validate_steps(steps, "steps")
        }
        "screenshot" => {
            if let Some(fmt) = obj.get("format") {
                if !fmt.as_str().is_some_and(|s| matches!(s, "png" | "jpeg")) {
                    return Err("invalid arguments.format".into());
                }
            }
            if let Some(w) = obj.get("maxWidth") {
                if !nonneg_num(w) {
                    return Err("invalid arguments.maxWidth".into());
                }
            }
            if let Some(q) = obj.get("quality") {
                if !nonneg_num(q) {
                    return Err("invalid arguments.quality".into());
                }
            }
            if let Some(path) = obj.get("path") {
                if !nonblank_str(path) {
                    return Err("invalid arguments.path".into());
                }
            }
            Ok(())
        }
        "controls" => {
            for k in ["animations", "stayAwake", "wake", "unlock", "immersive"] {
                if let Some(v) = obj.get(k) {
                    if !v.is_boolean() {
                        return Err(format!("invalid arguments.{k}"));
                    }
                }
            }
            if let Some(ori) = obj.get("orientation") {
                if !ori
                    .as_str()
                    .is_some_and(|s| matches!(s, "portrait" | "landscape"))
                {
                    return Err("invalid arguments.orientation".into());
                }
            }
            Ok(())
        }
        "record" => {
            let Some(path) = obj.get("path") else {
                return Err("missing arguments.path".into());
            };
            if !nonblank_str(path) {
                return Err("invalid arguments.path".into());
            }
            let Some(steps) = obj.get("steps") else {
                return Err("missing arguments.steps".into());
            };
            validate_steps(steps, "steps")
        }
        "replay" => {
            let has_path = obj.get("path").is_some_and(|v| !v.is_null());
            let has_rec = obj.get("recording").is_some_and(|v| !v.is_null());
            if has_path == has_rec {
                return Err("provide exactly one recording or path".into());
            }
            if let Some(path) = obj.get("path") {
                if !nonblank_str(path) {
                    return Err("invalid arguments.path".into());
                }
            }
            if let Some(vars) = obj.get("vars") {
                let Some(vars_obj) = vars.as_object() else {
                    return Err("invalid arguments.vars".into());
                };
                if !vars_obj.values().all(Value::is_string) {
                    return Err("invalid arguments.vars entry".into());
                }
            }
            for k in ["heal", "allowCoordinates", "stopOnError"] {
                if let Some(v) = obj.get(k) {
                    if !v.is_boolean() {
                        return Err(format!("invalid arguments.{k}"));
                    }
                }
            }
            if let Some(rec) = obj.get("recording") {
                let Some(rec_obj) = rec.as_object() else {
                    return Err("invalid arguments.recording".into());
                };
                let Some(steps) = rec_obj.get("steps") else {
                    return Err("invalid recording.steps".into());
                };
                validate_steps(steps, "recording.steps")?;
            }
            Ok(())
        }
        _ => Err("unknown tool".into()),
    }
}
