#!/usr/bin/env node
// MCP server: register this in your agent's MCP config. stdout is JSON-RPC only; logs go to stderr.
import { createMcpServer } from '../src/mcp.js';
createMcpServer();
process.stdin.on('end', () => process.exit(0));
