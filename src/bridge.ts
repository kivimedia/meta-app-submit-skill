import net from 'node:net';
import { randomUUID } from 'node:crypto';

export interface ExecResult {
  raw: string;
  value: string;  // unwrapped from hub's JSON-encoded string results
}

export interface InjectResult {
  chunks: number;
  bytes: number;
  result: string;
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
}

// Thin async wrapper around the hub.js TCP protocol.
// Supports JS execution in a browser tab and file injection via DataTransfer.
export class HubBridge {
  private socket: net.Socket | null = null;
  private buf = '';
  private pending = new Map<string, Pending>();
  readonly sessionId: string;

  constructor(sessionId?: string) {
    this.sessionId = sessionId ?? `meta-submit-${randomUUID().slice(0, 8)}`;
  }

  connect(host = '127.0.0.1', port = 18765): Promise<void> {
    return new Promise((resolve, reject) => {
      const sock = net.createConnection({ host, port }, () => {
        this.socket = sock;
        this.write({ type: 'register_mcp_client', sessionId: this.sessionId });
      });
      sock.setEncoding('utf-8');
      sock.on('data', (chunk: string) => this.onData(chunk, resolve));
      sock.on('error', reject);
      sock.on('close', () => {
        for (const p of this.pending.values()) p.reject(new Error('Hub socket closed'));
        this.pending.clear();
      });
    });
  }

  private onData(chunk: string, onRegistered?: () => void) {
    this.buf += chunk;
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) !== -1) {
      const line = this.buf.slice(0, idx).trim();
      this.buf = this.buf.slice(idx + 1);
      if (!line) continue;
      try {
        const msg = JSON.parse(line) as Record<string, unknown>;
        if (msg['type'] === 'registered' && onRegistered) {
          onRegistered();
          onRegistered = undefined;
          continue;
        }
        this.route(msg);
      } catch { /* malformed */ }
    }
  }

  private route(msg: Record<string, unknown>) {
    const id = msg['id'] as string | undefined;
    if (!id) return;
    const p = this.pending.get(id);
    if (!p) return;
    this.pending.delete(id);
    clearTimeout(p.timer);
    if (msg['type'] === 'tool_error' || msg['type'] === 'inject_error') {
      p.reject(new Error(String(msg['error'] ?? msg['data'] ?? 'unknown error')));
    } else {
      p.resolve(msg);
    }
  }

  private write(msg: object) {
    this.socket!.write(JSON.stringify(msg) + '\n');
  }

  private request<T>(msg: object, id: string, timeoutMs: number): Promise<T> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Hub request timeout after ${timeoutMs}ms (id=${id})`));
      }, timeoutMs);
      this.pending.set(id, { resolve: resolve as (v: unknown) => void, reject, timer });
      this.write(msg);
    });
  }

  // Execute arbitrary JS in a browser tab via the Chrome extension.
  async execJS(tabId: number, code: string, timeoutMs = 30_000): Promise<ExecResult> {
    const id = randomUUID();
    const msg = await this.request<Record<string, unknown>>({
      id,
      sessionId: this.sessionId,
      type: 'tool_request',
      tool: 'javascript_tool',
      args: { action: 'javascript_exec', tabId, text: code },
    }, id, timeoutMs);

    // Hub wraps results: result.content[0].text or result as string
    let raw = '';
    const result = msg['result'];
    if (result && typeof result === 'object') {
      const content = (result as Record<string, unknown>)['content'];
      if (Array.isArray(content) && content[0]) {
        raw = String((content[0] as Record<string, unknown>)['text'] ?? '');
      } else {
        raw = JSON.stringify(result);
      }
    } else {
      raw = String(result ?? '');
    }
    // Hub JSON-encodes string results: '"value"' -> 'value'
    const value = raw.startsWith('"') && raw.endsWith('"') ? JSON.parse(raw) as string : raw;
    return { raw, value };
  }

  // Inject a local file into a browser tab's file input via the DataTransfer API.
  // The tab must have a visible <input type="file"> when this resolves.
  async injectFile(tabId: number, filePath: string, videoName: string): Promise<InjectResult> {
    const id = randomUUID();
    const msg = await this.request<Record<string, unknown>>({
      type: 'inject_file_to_tab',
      id,
      args: { filePath, tabId, videoName },
    }, id, 300_000);  // 5 min - hub does the chunking, actually completes in ~2s
    return msg['data'] as InjectResult;
  }

  disconnect() {
    this.socket?.destroy();
    this.socket = null;
  }
}
