import { describe, expect, it } from 'vitest';
import { encodeMessage, extractMessages, LockLintServer } from '../src/server.js';
import type { JsonRpcMessage } from '../src/server.js';

function open(server: LockLintServer, uri: string, text: string): JsonRpcMessage[] {
  return server.handle({
    jsonrpc: '2.0',
    method: 'textDocument/didOpen',
    params: { textDocument: { uri, languageId: 'sql', version: 1, text } },
  });
}

describe('LSP framing', () => {
  it('round-trips messages across split chunks', () => {
    const stream =
      encodeMessage({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }) +
      encodeMessage({ jsonrpc: '2.0', method: 'initialized', params: {} });

    const first = extractMessages(Buffer.from(stream.slice(0, 10)));
    expect(first.messages).toHaveLength(0);

    const second = extractMessages(Buffer.concat([first.rest, Buffer.from(stream.slice(10))]));
    expect(second.messages).toHaveLength(2);
    expect(second.messages[0]?.method).toBe('initialize');
    expect(second.rest.length).toBe(0);
  });

  it('uses byte lengths for multibyte content', () => {
    const encoded = encodeMessage({ jsonrpc: '2.0', method: 'note', params: { text: '🔥 migration' } });
    const parsed = extractMessages(Buffer.from(encoded));
    expect(parsed.messages[0]?.params).toEqual({ text: '🔥 migration' });
  });
});

describe('LSP server', () => {
  it('answers initialize with full document sync and codeActionProvider', () => {
    const server = new LockLintServer();
    const [response] = server.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} });
    const result = response?.result as {
      capabilities: { textDocumentSync: number; codeActionProvider: boolean };
      serverInfo: { name: string };
    };
    expect(result.capabilities.textDocumentSync).toBe(1);
    expect(result.capabilities.codeActionProvider).toBe(true);
    expect(result.serverInfo.name).toBe('locklint');
  });

  it('publishes lock-aware diagnostics for a dangerous migration', () => {
    const server = new LockLintServer();
    const [notification] = open(server, 'file:///m.sql', 'ALTER TABLE users ADD COLUMN plan text NOT NULL;');
    expect(notification?.method).toBe('textDocument/publishDiagnostics');
    const params = notification?.params as { diagnostics: Array<{ code: string; severity: number; message: string }> };
    const codes = params.diagnostics.map((diagnostic) => diagnostic.code);
    expect(codes).toContain('MS001');
    expect(params.diagnostics.find((d) => d.code === 'MS001')?.severity).toBe(1);
    expect(params.diagnostics.find((d) => d.code === 'MS001')?.message).toContain('Fix:');
  });

  it('re-analyzes on change and clears on close', () => {
    const server = new LockLintServer();
    open(server, 'file:///m.sql', 'ALTER TABLE users ADD COLUMN bio text;');

    const [changed] = server.handle({
      jsonrpc: '2.0',
      method: 'textDocument/didChange',
      params: {
        textDocument: { uri: 'file:///m.sql', version: 2 },
        contentChanges: [{ text: 'DROP TABLE users;' }],
      },
    });
    const changedParams = changed?.params as { diagnostics: Array<{ code: string }> };
    expect(changedParams.diagnostics.map((d) => d.code)).toContain('MS013');

    const [closed] = server.handle({
      jsonrpc: '2.0',
      method: 'textDocument/didClose',
      params: { textDocument: { uri: 'file:///m.sql' } },
    });
    expect((closed?.params as { diagnostics: unknown[] }).diagnostics).toHaveLength(0);
  });

  it('offers a quick fix that applies the safe rewrite without swallowing the next statement', () => {
    const server = new LockLintServer();
    const sql = 'ALTER TABLE users ADD COLUMN plan text NOT NULL;\r\nALTER TABLE users ADD COLUMN bio text;';
    open(server, 'file:///fix.sql', sql);
    const [response] = server.handle({
      jsonrpc: '2.0',
      id: 3,
      method: 'textDocument/codeAction',
      params: {
        textDocument: { uri: 'file:///fix.sql' },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 10 } },
        context: { diagnostics: [] },
      },
    });
    const actions = response?.result as Array<{
      title: string;
      edit: {
        changes: Record<
          string,
          Array<{
            range: { start: { line: number; character: number }; end: { line: number; character: number } };
            newText: string;
          }>
        >;
      };
    }>;
    const ms001 = actions.find((action) => action.title.includes('MS001'));
    expect(ms001).toBeDefined();
    const edit = ms001?.edit.changes['file:///fix.sql']?.[0];
    expect(edit?.newText).toContain('ALTER TABLE users ADD COLUMN plan text;');
    // End stays on line 0 (does not swallow the CRLF before line 1).
    expect(edit?.range.end).toEqual({ line: 0, character: 'ALTER TABLE users ADD COLUMN plan text NOT NULL;'.length });
  });

  it('ignores incomplete change notifications and answers protocol requests', () => {
    const server = new LockLintServer();
    expect(
      server.handle({ jsonrpc: '2.0', method: 'textDocument/didChange', params: { textDocument: { uri: 'file:///x.sql' } } }),
    ).toEqual([]);

    const [shutdown] = server.handle({ jsonrpc: '2.0', id: 9, method: 'shutdown' });
    expect(shutdown?.result).toBeNull();

    const [noRange] = server.handle({ jsonrpc: '2.0', id: 10, method: 'textDocument/codeAction', params: {} });
    expect(noRange?.result).toEqual([]);
  });

  it('rejects unknown requests and honors exit', () => {
    const server = new LockLintServer();
    const [error] = server.handle({ jsonrpc: '2.0', id: 2, method: 'workspace/whatever' });
    expect(error?.error?.code).toBe(-32601);

    server.handle({ jsonrpc: '2.0', method: 'exit' });
    expect(server.exitRequested).toBe(true);
  });
});
