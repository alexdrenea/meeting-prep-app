// WorkIQ MCP Client — connects to @microsoft/workiq native binary via MCP SDK
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { existsSync, readdirSync } from 'fs';
import { join } from 'path';
import { execSync } from 'child_process';

let client = null;
let transport = null;
let available = false;
let connecting = false;

export function workiqAvailable() {
  return available;
}

// Resolve the native workiq binary path (bypasses npx wrapper which breaks stdio piping)
function resolveWorkiqBinary() {
  // Check common npx cache locations
  const homeDir = process.env.USERPROFILE || process.env.HOME || '';
  const npxCacheDir = join(homeDir, 'AppData', 'Local', 'npm-cache', '_npx');

  if (existsSync(npxCacheDir)) {
    for (const entry of readdirSync(npxCacheDir)) {
      const binName = process.platform === 'win32' ? 'workiq.exe' : 'workiq';
      const platformDir = process.platform === 'win32' ? 'win-x64' : process.platform === 'darwin' ? 'osx-arm64' : 'linux-x64';
      const candidate = join(npxCacheDir, entry, 'node_modules', '@microsoft', 'workiq', 'bin', platformDir, binName);
      if (existsSync(candidate)) return candidate;
    }
  }

  // Fallback: try to resolve via require
  try {
    const result = execSync('node -e "const p=require(\'@microsoft/workiq/lib/install\');console.log(p.getBinaryPath())"', {
      timeout: 30000,
      encoding: 'utf-8',
    }).trim();
    if (result && existsSync(result)) return result;
  } catch {}

  return null;
}

async function ensureConnected() {
  if (available && client) return;
  if (connecting) {
    for (let i = 0; i < 60; i++) {
      await new Promise(r => setTimeout(r, 1000));
      if (available) return;
      if (!connecting) break;
    }
    if (!available) throw new Error('WorkIQ connection timed out');
    return;
  }

  connecting = true;
  try {
    // Find the native binary — npx wrapper breaks stdio piping on Windows
    let binaryPath = resolveWorkiqBinary();
    if (!binaryPath) {
      // Ensure package is installed first, then retry
      console.log('WorkIQ: Installing @microsoft/workiq...');
      execSync('npx -y @microsoft/workiq version', { timeout: 60000, stdio: 'ignore' });
      binaryPath = resolveWorkiqBinary();
      if (!binaryPath) throw new Error('Could not find WorkIQ binary after install');
    }

    console.log(`WorkIQ: Using binary at ${binaryPath}`);

    transport = new StdioClientTransport({ command: binaryPath, args: ['mcp'] });
    client = new Client({ name: 'meeting-insights', version: '1.0.0' });

    await client.connect(transport);
    console.log('WorkIQ: Connected via MCP SDK');

    // Verify tools
    const { tools } = await client.listTools();
    const toolNames = tools.map(t => t.name);
    console.log(`WorkIQ: ${toolNames.length} tool(s) available: ${toolNames.join(', ')}`);

    available = true;
  } catch (err) {
    console.error('WorkIQ: Failed to connect —', err.message);
    available = false;
    client = null;
    transport = null;
    throw err;
  } finally {
    connecting = false;
  }
}

export async function initWorkIQ() {
  try {
    await ensureConnected();
    return true;
  } catch {
    return false;
  }
}

// Accept the EULA (required before first use in a new environment)
export async function acceptEula() {
  await ensureConnected();
  const result = await client.callTool({
    name: 'accept_eula',
    arguments: { eulaUrl: 'https://github.com/microsoft/work-iq-mcp' },
  });
  return result;
}

// Ask WorkIQ a question — returns the text response
export async function askWorkIQ(question) {
  await ensureConnected();
  const result = await client.callTool({
    name: 'ask_work_iq',
    arguments: { question },
  });

  // Extract text content from MCP response
  if (result.content && Array.isArray(result.content)) {
    return result.content
      .filter(c => c.type === 'text')
      .map(c => c.text)
      .join('\n');
  }
  return JSON.stringify(result);
}

// Graceful shutdown
export async function closeWorkIQ() {
  if (client) {
    try { await client.close(); } catch {}
  }
  client = null;
  transport = null;
  available = false;
}
