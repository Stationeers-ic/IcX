import { afterEach, describe, expect, test } from "bun:test";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import path from "node:path";

class RpcClient {
  private buffer = Buffer.alloc(0);
  private nextId = 1;
  private readonly pending = new Map<number, (value: unknown) => void>();
  private readonly notifications = new Map<string, unknown[]>();

  constructor(readonly child: ChildProcessWithoutNullStreams) {
    child.stdout.on("data", (chunk: Buffer) => {
      this.buffer = Buffer.concat([this.buffer, chunk]);
      this.readMessages();
    });
  }

  request(method: string, params: unknown): Promise<unknown> {
    const id = this.nextId++;
    const response = new Promise<unknown>((resolve) => this.pending.set(id, resolve));
    this.send({ jsonrpc: "2.0", id, method, params });
    return response;
  }

  notify(method: string, params: unknown): void {
    this.send({ jsonrpc: "2.0", method, params });
  }

  async waitForNotification(method: string): Promise<unknown> {
    for (let i = 0; i < 100; i++) {
      const messages = this.notifications.get(method);
      if (messages?.length) return messages.shift();
      await Bun.sleep(10);
    }
    throw new Error(`Notification ${method} was not received`);
  }

  private send(message: unknown): void {
    const body = Buffer.from(JSON.stringify(message));
    this.child.stdin.write(`Content-Length: ${body.length}\r\n\r\n`);
    this.child.stdin.write(body);
  }

  private readMessages(): void {
    while (true) {
      const headerEnd = this.buffer.indexOf("\r\n\r\n");
      if (headerEnd < 0) return;
      const header = this.buffer.slice(0, headerEnd).toString();
      const length = Number(header.match(/Content-Length: (\d+)/i)?.[1]);
      if (this.buffer.length < headerEnd + 4 + length) return;
      const body = this.buffer.slice(headerEnd + 4, headerEnd + 4 + length).toString();
      this.buffer = this.buffer.slice(headerEnd + 4 + length);
      const message = JSON.parse(body);
      if (message.id !== undefined && this.pending.has(message.id)) {
        this.pending.get(message.id)!(message.result ?? message.error);
        this.pending.delete(message.id);
      } else if (message.method) {
        const messages = this.notifications.get(message.method) ?? [];
        messages.push(message.params);
        this.notifications.set(message.method, messages);
      }
    }
  }
}

describe("LSP stdio", () => {
  let client: RpcClient | undefined;

  afterEach(() => {
    client?.child.kill();
    client = undefined;
  });

  test("initialize, diagnostics, completion и icx/compile", async () => {
    const child = spawn(process.execPath, [path.resolve(process.env.ICX_LSP_ENTRY ?? "src/lsp/server.ts"), "--stdio"], {
      cwd: path.resolve("."),
      stdio: ["pipe", "pipe", "pipe"],
    });
    client = new RpcClient(child);
    const initialized = (await client.request("initialize", {
      processId: null,
      rootUri: null,
      capabilities: {},
    })) as { capabilities: { hoverProvider: boolean; codeActionProvider: boolean } };
    expect(initialized.capabilities.hoverProvider).toBeTrue();
    expect(initialized.capabilities.codeActionProvider).toBeTrue();
    client.notify("initialized", {});
    const uri = "file:///stdio-test.icx";
    client.notify("textDocument/didOpen", {
      textDocument: { uri, languageId: "icx", version: 1, text: "var a = 1\na += 2" },
    });
    const diagnostics = (await client.waitForNotification("textDocument/publishDiagnostics")) as {
      diagnostics: unknown[];
    };
    expect(diagnostics.diagnostics).toEqual([]);
    const completion = (await client.request("textDocument/completion", {
      textDocument: { uri },
      position: { line: 1, character: 1 },
    })) as unknown[];
    expect(completion.some((item) => (item as { label: string }).label === "a")).toBeTrue();
    const compiled = (await client.request("icx/compile", { textDocument: { uri } })) as {
      outputs: { code: string; memUsage: { lines: { used: number } } }[];
    };
    expect(compiled.outputs[0]?.code).toContain("add r0 r0 r14");
    expect(compiled.outputs[0]?.memUsage.lines.used).toBeGreaterThan(0);
    client.notify("textDocument/didChange", {
      textDocument: { uri, version: 2 },
      contentChanges: [{ text: "if true {\nvar a=1\na+=2\n}" }],
    });
    const formatted = (await client.request("textDocument/formatting", {
      textDocument: { uri },
      options: { tabSize: 2, insertSpaces: true },
    })) as { newText: string }[];
    expect(formatted[0]?.newText).toBe("if true {\n  var a = 1\n  a += 2\n}");
    client.notify("textDocument/didChange", {
      textDocument: { uri, version: 3 },
      contentChanges: [{ text: 'debug.log("Acceleration", Acceleration)' }],
    });
    const actions = (await client.request("textDocument/codeAction", {
      textDocument: { uri },
      range: { start: { line: 0, character: 26 }, end: { line: 0, character: 38 } },
      context: { diagnostics: [] },
    })) as { edit: { changes: Record<string, { newText: string }[]> } }[];
    expect(actions[0]?.edit.changes[uri]?.[0]?.newText).toBe("LogicType.Acceleration");
  });
});
