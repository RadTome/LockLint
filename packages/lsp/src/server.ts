#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzeSql, parseSql } from '@locklint/engine';
import type { Severity } from '@locklint/engine';

/**
 * Minimal Language Server for LockLint.
 *
 * Dependency-free JSON-RPC over stdio with full-text document sync. It
 * publishes diagnostics for every open migration using the same engine as the
 * CLI and the playground, so editors get the exact same findings.
 */

export interface JsonRpcMessage {
  jsonrpc: '2.0';
  id?: number | string | null;
  method?: string;
  params?: unknown;
  result?: unknown;
  error?: { code: number; message: string };
}

export interface LspDiagnostic {
  range: {
    start: { line: number; character: number };
    end: { line: number; character: number };
  };
  severity: number;
  code: string;
  source: string;
  message: string;
}

const LSP_SEVERITY: Record<Severity, number> = {
  critical: 1,
  high: 1,
  medium: 2,
  low: 3,
  info: 4,
};

interface TrackedDiagnostic {
  diagnostic: LspDiagnostic;
  ruleId: string;
  line: number;
  rewrite?: string;
}

/** Frame a JSON-RPC message with the LSP base protocol header. */
export function encodeMessage(message: JsonRpcMessage): string {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`;
}

/** Pull complete messages out of a byte buffer; returns the unconsumed tail. */
export function extractMessages(buffer: Buffer): { messages: JsonRpcMessage[]; rest: Buffer } {
  const messages: JsonRpcMessage[] = [];
  let rest = buffer;

  while (true) {
    const headerEnd = rest.indexOf('\r\n\r\n');
    if (headerEnd === -1) break;
    const header = rest.subarray(0, headerEnd).toString('ascii');
    const match = /content-length:\s*(\d+)/i.exec(header);
    if (!match) {
      rest = rest.subarray(headerEnd + 4);
      continue;
    }
    const length = Number(match[1]);
    const bodyStart = headerEnd + 4;
    if (rest.length - bodyStart < length) break;
    const body = rest.subarray(bodyStart, bodyStart + length).toString('utf8');
    try {
      messages.push(JSON.parse(body) as JsonRpcMessage);
    } catch {
      // Ignore malformed frames; keep the stream alive.
    }
    rest = rest.subarray(bodyStart + length);
  }
  return { messages, rest };
}

export class LockLintServer {
  private documents = new Map<string, string>();
  private latest = new Map<string, TrackedDiagnostic[]>();
  exitRequested = false;

  /** Handle one message and return the messages to send back. */
  handle(message: JsonRpcMessage): JsonRpcMessage[] {
    const out: JsonRpcMessage[] = [];
    const respond = (result: unknown): void => {
      if (message.id !== undefined) out.push({ jsonrpc: '2.0', id: message.id, result });
    };
    const fail = (code: number, text: string): void => {
      if (message.id !== undefined) {
        out.push({ jsonrpc: '2.0', id: message.id, error: { code, message: text } });
      }
    };

    switch (message.method) {
      case 'initialize':
        respond({
          capabilities: { textDocumentSync: 1, codeActionProvider: true },
          serverInfo: { name: 'locklint', version: '0.1.0' },
        });
        break;
      case 'initialized':
        break;
      case 'shutdown':
        respond(null);
        break;
      case 'exit':
        this.exitRequested = true;
        break;
      case 'textDocument/didOpen': {
        const doc = (message.params as { textDocument?: { uri?: string; text?: string } } | undefined)?.textDocument;
        if (doc?.uri && typeof doc.text === 'string') {
          this.documents.set(doc.uri, doc.text);
          out.push(this.publish(doc.uri));
        }
        break;
      }
      case 'textDocument/didChange': {
        const params = message.params as
          | { textDocument?: { uri?: string }; contentChanges?: Array<{ text?: string }> }
          | undefined;
        const uri = params?.textDocument?.uri;
        const text = params?.contentChanges?.[0]?.text;
        if (uri && typeof text === 'string') {
          this.documents.set(uri, text);
          out.push(this.publish(uri));
        }
        break;
      }
      case 'textDocument/codeAction': {
        const params = message.params as
          | { textDocument?: { uri?: string }; range?: { start: { line: number }; end: { line: number } } }
          | undefined;
        const uri = params?.textDocument?.uri;
        const range = params?.range;
        respond(uri && range ? this.codeActions(uri, range.start.line, range.end.line) : []);
        break;
      }
      case 'textDocument/didClose': {
        const uri = (message.params as { textDocument?: { uri?: string } } | undefined)?.textDocument?.uri;
        if (uri) {
          this.documents.delete(uri);
          this.latest.delete(uri);
          out.push({
            jsonrpc: '2.0',
            method: 'textDocument/publishDiagnostics',
            params: { uri, diagnostics: [] },
          });
        }
        break;
      }
      default:
        if (message.id !== undefined && message.method) fail(-32601, `Unsupported method: ${message.method}`);
    }
    return out;
  }

  private publish(uri: string): JsonRpcMessage {
    const text = this.documents.get(uri) ?? '';
    const lines = text.split(/\r?\n/);
    const report = analyzeSql(text);
    const tracked: TrackedDiagnostic[] = report.findings.map((finding) => {
      const line = Math.max(0, finding.line - 1);
      const lineLength = lines[line]?.length ?? 0;
      const notes = [
        finding.lock ? `Lock: ${finding.lock.level} (${finding.lock.duration}).` : '',
        finding.suggestion ? `Fix: ${finding.suggestion}` : '',
        finding.rewrite ? `\n${finding.rewrite}` : '',
      ].filter(Boolean);
      return {
        ruleId: finding.ruleId,
        line: finding.line,
        rewrite: finding.rewrite,
        diagnostic: {
          range: { start: { line, character: 0 }, end: { line, character: Math.max(1, lineLength) } },
          severity: LSP_SEVERITY[finding.severity],
          code: finding.ruleId,
          source: 'locklint',
          message: `${finding.message}\n\n${notes.join('\n')}`,
        },
      };
    });
    this.latest.set(uri, tracked);
    return {
      jsonrpc: '2.0',
      method: 'textDocument/publishDiagnostics',
      params: { uri, diagnostics: tracked.map((entry) => entry.diagnostic) },
    };
  }

  /** Quick fixes for findings with a generated rewrite inside the requested lines. */
  private codeActions(uri: string, startLine: number, endLine: number): unknown[] {
    const tracked = this.latest.get(uri) ?? [];
    const docText = this.documents.get(uri) ?? '';
    const lines = docText.split(/\r?\n/);
    const statements = parseSql(docText);
    const actions: unknown[] = [];

    for (const entry of tracked) {
      if (!entry.rewrite) continue;
      const statement = statements.find((item) => entry.line >= item.startLine && entry.line <= item.endLine);
      if (!statement) continue;
      const stmtStart = statement.startLine - 1;
      const stmtEnd = statement.endLine - 1;
      if (stmtEnd < startLine || stmtStart > endLine) continue;
      const lastLine = Math.min(stmtEnd, Math.max(0, lines.length - 1));
      const end = { line: lastLine, character: lines[lastLine]?.length ?? 0 };
      actions.push({
        title: `Apply LockLint safe rewrite (${entry.ruleId})`,
        kind: 'quickfix',
        diagnostics: [entry.diagnostic],
        edit: {
          changes: {
            [uri]: [
              {
                range: { start: { line: stmtStart, character: 0 }, end },
                newText: entry.rewrite,
              },
            ],
          },
        },
      });
    }
    return actions;
  }
}

/** Serve LSP over stdin/stdout until the client sends exit. */
export async function runStdio(): Promise<void> {
  const server = new LockLintServer();
  let buffer: Buffer = Buffer.alloc(0);

  for await (const chunk of process.stdin) {
    buffer = Buffer.concat([buffer, Buffer.from(chunk as Uint8Array)]);
    const { messages, rest } = extractMessages(buffer);
    buffer = rest;
    for (const message of messages) {
      for (const response of server.handle(message)) {
        process.stdout.write(encodeMessage(response));
      }
      if (server.exitRequested) return;
    }
  }
}

function isMainModule(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return import.meta.url === pathToFileURL(process.argv[1]).href;
  }
}

if (isMainModule()) await runStdio();
