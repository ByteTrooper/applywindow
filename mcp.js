// Minimal Streamable HTTP JSON-RPC client for the hirist MCP. Key lives only in this module's memory.
const ENDPOINT = 'https://www.hirist.com/hiristTechground/mcp';
let key = '';
let nextId = 1;

export function setKey(k) { key = k.trim(); }
export function hasKey() { return !!key; }

async function rpc(method, params) {
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id: nextId++, method, params }),
  });
  if (!res.ok) throw new Error(res.status === 401 ? 'HTTP 401: check the MCP key' : `HTTP ${res.status}`);
  const body = await res.text();
  // Server answers as SSE ("data: {...}") or plain JSON.
  const line = body.split('\n').find(l => l.startsWith('data: '));
  const msg = JSON.parse(line ? line.slice(6) : body);
  if (msg.error) throw new Error(`${msg.error.code}: ${msg.error.message}`);
  return msg.result;
}

// Calls a tool and returns its parsed JSON payload.
export async function tool(name, args = {}) {
  const r = await rpc('tools/call', { name, arguments: args });
  const text = r.content?.[0]?.text ?? '';
  if (r.isError) throw new Error(text);
  try { return JSON.parse(text); } catch { return text; }
}

// Read-only SELECT; returns rows.
export async function sql(query) {
  const r = await tool('run_sql', { sql: query });
  return r.rows ?? [];
}

// SQL string literal escaping for user-typed values.
export const lit = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
