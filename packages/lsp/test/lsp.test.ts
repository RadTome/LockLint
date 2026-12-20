import { describe, expect, it } from 'vitest';
import { MAX_SQL_BYTES } from '@locklint/engine';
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

  it('reports an oversized document as a diagnostic instead of analyzing it', () => {
    const server = new LockLintServer();
    const oversized = `-- ${'x'.repeat(MAX_SQL_BYTES)}\nALTER TABLE users ADD COLUMN bio text;`;
    const [notification] = open(server, 'file:///big.sql', oversized);
    const params = notification?.params as {
      diagnostics: Array<{ code: string; severity: number; message: string }>;
    };
    expect(params.diagnostics).toHaveLength(1);
    expect(params.diagnostics[0]?.code).toBe('SQL_TOO_LARGE');
    expect(params.diagnostics[0]?.severity).toBe(1);
    expect(params.diagnostics[0]?.message).toContain(String(MAX_SQL_BYTES));

    // No quick fixes are offered, and the server keeps answering requests.
    const [actions] = server.handle({
      jsonrpc: '2.0',
      id: 5,
      method: 'textDocument/codeAction',
      params: {
        textDocument: { uri: 'file:///big.sql' },
        range: { start: { line: 0, character: 0 }, end: { line: 0, character: 1 } },
      },
    });
    expect(actions?.result).toEqual([]);
    const [shutdown] = server.handle({ jsonrpc: '2.0', id: 6, method: 'shutdown' });
    expect(shutdown?.result).toBeNull();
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
    // The edit covers only the statement text (not the semicolon or the CRLF).
    expect(edit?.range.end).toEqual({ line: 0, character: 'ALTER TABLE users ADD COLUMN plan text NOT NULL'.length });
  });

  it('offers a quick fix covering only the offending statement when two share a line', () => {
    const server = new LockLintServer();
    const prefix = 'ALTER TABLE keep ADD COLUMN fine text; ';
    const offending = 'ALTER TABLE users ADD COLUMN plan text NOT NULL';
    open(server, 'file:///shared.sql', `${prefix}${offending};`);
    const [response] = server.handle({
      jsonrpc: '2.0',
      id: 4,
      method: 'textDocument/codeAction',
      params: {
        textDocument: { uri: 'file:///shared.sql' },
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
    const edit = ms001?.edit.changes['file:///shared.sql']?.[0];
    expect(edit?.range.start).toEqual({ line: 0, character: prefix.length });
    expect(edit?.range.end).toEqual({ line: 0, character: prefix.length + offending.length });
    expect(edit?.newText).toContain('ALTER TABLE users ADD COLUMN plan text;');
  });

  it('targets the real statement when a preceding comment repeats it verbatim', () => {
    const server = new LockLintServer();
    const statement = 'CREATE INDEX i1 ON a (x)';
    const sql = `-- ${statement}\n${statement};`;
    open(server, 'file:///comment.sql', sql);
    const [response] = server.handle({
      jsonrpc: '2.0',
      id: 7,
      method: 'textDocument/codeAction',
      params: {
        textDocument: { uri: 'file:///comment.sql' },
        range: { start: { line: 1, character: 0 }, end: { line: 1, character: statement.length } },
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
    expect(actions.length).toBeGreaterThan(0);
    const edit = actions[0]?.edit.changes['file:///comment.sql']?.[0];
    expect(edit?.range.start).toEqual({ line: 1, character: 0 });
    expect(edit?.range.end).toEqual({ line: 1, character: statement.length });
    expect(edit?.newText).toContain('CONCURRENTLY');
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
