#[tokio::main]
async fn main() {
    if let Err(e) = adb_agent_mcp::serve_stdio().await {
        eprintln!("adb-agent-mcp error: {e}");
        std::process::exit(1);
    }
}
