#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { analyzeSql, ENGINE_VERSION, exceedsSqlLimit, MAX_SQL_BYTES, parseSql, sqlByteLength } from '@locklint/engine';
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
  statementIndex: number;
  rewrite?: string;
}

/** Character offset -> LSP position (line, UTF-16 column). */
function offsetToPosition(text: string, offset: number): { line: number; character: number } {
  let line = 0;
  let lineStart = 0;
  const limit = Math.max(0, Math.min(offset, text.length));
  for (let i = 0; i < limit; i++) {
    if (text[i] === '\n') {
      line++;
      lineStart = i + 1;
    }
  }
  return { line, character: limit - lineStart };
}

/** Exact character range of every parsed statement, from lexer offsets. */
function statementSpans(_text: string, statements: ReturnType<typeof parseSql>): Map<number, { start: number; end: number }> {
  const spans = new Map<number, { start: number; end: number }>();
  for (const statement of statements) {
    spans.set(statement.index, { start: statement.startOffset, end: statement.endOffset });
  }
  return spans;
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
          serverInfo: { name: 'locklint', version: ENGINE_VERSION },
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
    if (exceedsSqlLimit(text)) {
      const diagnostic: LspDiagnostic = {
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
        severity: 1,
        code: 'SQL_TOO_LARGE',
        source: 'locklint',
        message: `SQL document is ${sqlByteLength(text)} bytes, which exceeds the ${MAX_SQL_BYTES}-byte limit. Split it into smaller statements or files.`,
      };
      this.latest.set(uri, [{ diagnostic, ruleId: 'SQL_TOO_LARGE', line: 1, statementIndex: -1 }]);
      return {
        jsonrpc: '2.0',
        method: 'textDocument/publishDiagnostics',
        params: { uri, diagnostics: [diagnostic] },
      };
    }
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
        statementIndex: finding.statementIndex,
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
    const eol = docText.includes('\r\n') ? '\r\n' : '\n';
    const statements = parseSql(docText);
    const spans = statementSpans(docText, statements);
    const actions: unknown[] = [];

    for (const entry of tracked) {
      if (!entry.rewrite) continue;
      const span = spans.get(entry.statementIndex);
      if (!span) continue;
      const range = {
        start: offsetToPosition(docText, span.start),
        end: offsetToPosition(docText, span.end),
      };
      // Ignore quick fixes for statements outside the requested line range.
      if (range.end.line < startLine || range.start.line > endLine) continue;
      actions.push({
        title: `Apply LockLint safe rewrite (${entry.ruleId})`,
        kind: 'quickfix',
        diagnostics: [entry.diagnostic],
        edit: {
          changes: {
            [uri]: [
              {
                range,
                newText: eol === '\n' ? entry.rewrite : entry.rewrite.replace(/\r?\n/g, eol),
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
