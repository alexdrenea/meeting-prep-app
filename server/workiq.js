// WorkIQ MCP Client — connects to @microsoft/workiq MCP server as a child process
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

let client = null;
let transport = null;
let connecting = false;
let available = false;

export function workiqAvailable() {
  return available;
}

async function ensureConnected() {
  if (client && available) return client;
  if (connecting) {
    // Wait for existing connection attempt
    for (let i = 0; i < 30; i++) {
      await new Promise(r => setTimeout(r, 1000));
      if (available) return client;
      if (!connecting) break;
    }
    if (!available) throw new Error('WorkIQ connection timed out');
    return client;
  }

  connecting = true;
  try {
    transport = new StdioClientTransport({
      command: 'npx',
      args: ['-y', '@microsoft/workiq', 'mcp'],
    });

    client = new Client({ name: 'meeting-insights', version: '1.0.0' });

    // Handle process exit
    transport.onclose = () => {
      console.error('WorkIQ: MCP server disconnected');
      available = false;
      client = null;
      transport = null;
    };

    await client.connect(transport);

    // List available tools to verify connection
    const { tools } = await client.listTools();
    console.log(`WorkIQ: Connected, ${tools.length} tool(s) available: ${tools.map(t => t.name).join(', ')}`);
    available = true;
    return client;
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

// Ask WorkIQ a question — returns the text response
export async function askWorkIQ(question) {
  const c = await ensureConnected();
  const result = await c.callTool({ name: 'ask_work_iq', arguments: { question } });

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
  if (transport) {
    try { await transport.close(); } catch {}
  }
  client = null;
  transport = null;
  available = false;
}
