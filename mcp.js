// Minimal Streamable HTTP JSON-RPC client for the hirist MCP. Key lives only in this module's memory.
const ENDPOINT = 'https://www.hirist.com/hiristTechground/mcp';
let key = '';
let nextId = 1;

export function setKey(k) { key = k.trim(); }
export function hasKey() { return !!key; }

async function rpc(method, params, tries = 3) {
  const id = nextId++;
  const res = await fetch(ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Accept': 'application/json, text/event-stream',
      'Authorization': `Bearer ${key}`,
    },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    signal: AbortSignal.timeout(25000), // a stalled call must not freeze the page
  });
  // Five panels query at once; back off on rate limits instead of failing the demo.
  if (res.status === 429 && tries > 1) {
    await new Promise(r => setTimeout(r, 800 * (4 - tries) + Math.random() * 400));
    return rpc(method, params, tries - 1);
  }
  if (!res.ok) throw new Error(res.status === 401 ? 'HTTP 401: check the MCP key' : `HTTP ${res.status}`);
  const body = await res.text();
  // Server answers as SSE events (possibly several, multi-line) or plain JSON; take the reply with our id.
  const events = body.includes('data:')
    ? body.split(/\r?\n\r?\n/).map(ev => ev.split(/\r?\n/).filter(l => l.startsWith('data:')).map(l => l.slice(5).trimStart()).join('\n')).filter(Boolean)
    : [body];
  const msg = events.map(e => { try { return JSON.parse(e); } catch { return null; } }).find(m => m && m.id === id);
  if (!msg) throw new Error(`Unreadable MCP reply: ${body.slice(0, 120)}`);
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
  if (typeof r !== 'object' || r === null) throw new Error(String(r).slice(0, 200));
  return r.rows ?? [];
}

// SQL string literal escaping for user-typed values.
export const lit = s => `'${String(s).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
