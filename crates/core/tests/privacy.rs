use adb_agent_kit::privacy::*;
use serde_json::json;
#[test]
fn disabled_paths_include_nested_recordings() {
    for val in [
        json!({"path":"x"}),
        json!({"steps":[{"path":""}]}),
        json!({"recording":{"steps":[{"path":"x"}]}}),
    ] {
        assert!(check_paths(&val, true).is_err());
        assert!(check_paths(&val, false).is_ok());
    }
    assert!(check_paths(&json!({"steps":[{"path":null}]}), true).is_ok());
}
#[test]
fn private_flows_and_selector_echoes() {
    let raw = json!({"steps":[{"action":"type","value":"pin","detail":"pin"},{"action":"type","value":"pin123","error":"pin123","screenAtFailure":"pin"},{"action":"tap","target":{"text":"pin123 pin"},"until":{"desc":"pin"}}]});
    let safe = stored_recording(&raw);
    assert!(!safe.to_string().contains("pin"));
    assert_eq!(safe["steps"][2]["target"]["text"], "{{input2}} {{input1}}");
    assert_eq!(raw["steps"][0]["value"], "pin");
    let result = json!({"results":[{"step":raw["steps"][0],"ok":false,"error":"pin"}],"screen":"pin","healed":[{"step":0,"method":"selector","matched":"pin"}]});
    assert!(!public_result(&result).to_string().contains("pin"));
}
#[cfg(unix)]
#[test]
fn private_replacement_and_trace_links() {
    use std::{
        fs,
        os::unix::fs::{symlink, PermissionsExt},
    };
    let dir = std::env::temp_dir().join(format!("adbk-{}", getrandom::u64().unwrap()));
    fs::create_dir(&dir).unwrap();
    let path = dir.join("output");
    let link = dir.join("link");
    fs::write(&path, b"old").unwrap();
    write_private(&path, b"new").unwrap();
    assert_eq!(
        fs::metadata(&path).unwrap().permissions().mode() & 0o777,
        0o600
    );
    symlink(&path, &link).unwrap();
    assert!(write_private(&link, b"bad").is_err());
    append_trace(&link, &json!(1)).unwrap();
    fs::remove_file(&link).unwrap();
    fs::hard_link(&path, &link).unwrap();
    append_trace(&path, &json!(1)).unwrap();
    assert_eq!(fs::read(&path).unwrap(), b"new");
    fs::remove_file(&link).unwrap();
    append_trace(&link, &json!(2)).unwrap();
    assert_eq!(fs::read(&link).unwrap(), b"2\n");
    fs::set_permissions(&link, fs::Permissions::from_mode(0o644)).unwrap();
    append_trace(&link, &json!(3)).unwrap();
    assert_eq!(fs::read(&link).unwrap(), b"2\n");
    fs::remove_dir_all(dir).unwrap();
}
