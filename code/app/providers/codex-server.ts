import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { ProviderFailure } from './failure.ts';

type Message = { id?: number | string; method?: string; params?: any; result?: any; error?: { message?: string } };

/** Private JSONL connection. No shell, shared daemon, credential copying, or request replay. */
export class CodexServer {
  child: ChildProcessWithoutNullStreams;
  nextId = 1;
  pending = new Map<number, { resolve: (value: any) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }>();
  onNotification?: (method: string, params: any) => void;
  onFailure?: (error: Error) => void;
  closed = false;
  stopped: Promise<void>;
  private exitHandler = () => this.close();
  constructor(executable: string, args: string[], cwd: string, env: NodeJS.ProcessEnv) {
    this.child = spawn(executable, args, { cwd, env, shell: false, windowsHide: true, stdio: "pipe" });
    this.stopped = new Promise(resolve => this.child.once("close", () => resolve()));
    process.once("exit", this.exitHandler);
    let buffer = "";
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (chunk: string) => {
      buffer += chunk;
      if (buffer.length > 2_000_000) { this.close(new ProviderFailure('invalid-response')); return; }
      let end: number;
      while ((end = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
        if (!line.trim()) continue;
        try { this.receive(JSON.parse(line)); }
        catch { this.close(new ProviderFailure('invalid-response')); return; }
      }
    });
    // Drain diagnostics without persisting potentially private runtime data.
    this.child.stderr.resume();
    this.child.stdin.on("error", () => this.close(new ProviderFailure('network')));
    this.child.on("error", () => this.close(new ProviderFailure('network')));
    this.child.on("close", () => this.close(new ProviderFailure('network')));
  }
  private receive(message: Message): void {
    if (message.method && message.id !== undefined) {
      // Augment alone dispatches tools; never approve native Codex actions.
      this.child.stdin.write(JSON.stringify({ id: message.id, error: { code: -32601, message: "Augment does not support provider-side tool requests." } }) + "\n");
      this.close(new Error("Codex requested an unsupported provider-side action; no Augment tool was executed."));
    } else if (message.id !== undefined) {
      const pending = this.pending.get(Number(message.id));
      if (!pending) return;
      clearTimeout(pending.timer); this.pending.delete(Number(message.id));
      if (message.error) {
        pending.reject(new ProviderFailure('rejected'));
      } else pending.resolve(message.result);
    } else if (message.method) this.onNotification?.(message.method, message.params);
  }
  notify(method: string): void {
    if (this.closed) throw new Error("Codex connection is closed.");
    this.child.stdin.write(JSON.stringify({ method }) + "\n");
  }
  request(method: string, params: unknown, timeoutMs = 120_000): Promise<any> {
    if (this.closed) return Promise.reject(new Error("Codex connection is closed. Restart Augment to reconnect."));
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const timer = setTimeout(() => this.close(new ProviderFailure('timeout')), timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      this.child.stdin.write(JSON.stringify({ id, method, params }) + "\n");
    });
  }
  close(error = new Error("Codex connection closed.")): void {
    if (this.closed) return;
    this.closed = true;
    process.off("exit", this.exitHandler);
    for (const pending of this.pending.values()) { clearTimeout(pending.timer); pending.reject(error); }
    this.pending.clear();
    this.child.kill();
    this.onFailure?.(error);
  }
}
