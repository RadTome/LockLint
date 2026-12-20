import { describe, expect, it } from 'vitest';
import { parseSql, splitSqlChunks, stripSqlComments } from '@locklint/engine';

describe('SQL parser', () => {
  it('splits statements and reports 1-based line numbers', () => {
    const sql = 'ALTER TABLE a ADD COLUMN x int;\n\nCREATE INDEX i ON a (x);';
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]?.startLine).toBe(1);
    expect(statements[1]?.startLine).toBe(3);
    expect(statements[0]?.command).toBe('ALTER TABLE');
    expect(statements[1]?.command).toBe('CREATE INDEX');
  });

  it('ignores semicolons inside single-quoted strings and handles doubled quotes', () => {
    const sql = "INSERT INTO notes VALUES ('a; b', 'it''s; fine'); INSERT INTO notes VALUES ('x');";
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]?.raw).toContain("'a; b'");
  });

  it('ignores semicolons inside dollar-quoted bodies', () => {
    const sql = `CREATE FUNCTION f() RETURNS void AS $$
BEGIN
  PERFORM 1;
  PERFORM 2;
END;
$$ LANGUAGE plpgsql;
SELECT f();`;
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]?.command).toBe('CREATE FUNCTION');
  });

  it('handles nested block comments and does not split inside them', () => {
    const sql = '/* outer /* inner; */ still; */ SELECT 1; SELECT 2;';
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]?.normalized).toBe('SELECT 1');
  });

  it('ignores semicolons in quoted identifiers', () => {
    const statements = parseSql('SELECT 1 AS "semi;colon"; SELECT 2;');
    expect(statements).toHaveLength(2);
  });

  it('tracks explicit transaction context', () => {
    const statements = parseSql('BEGIN;\nALTER TABLE t ADD COLUMN x int;\nCOMMIT;\nALTER TABLE t ADD COLUMN y int;');
    expect(statements[1]?.inTransaction).toBe(true);
    expect(statements[1]?.transactionId).toBe(1);
    expect(statements[3]?.inTransaction).toBe(false);
  });

  it('points at code, not leading comments', () => {
    const statements = parseSql('-- a comment\n-- another\nALTER TABLE t ADD COLUMN x int;');
    expect(statements[0]?.startLine).toBe(3);
  });

  it('handles multiple statements on one line', () => {
    const statements = parseSql('SELECT 1; SELECT 2; SELECT 3;');
    expect(statements).toHaveLength(3);
    expect(statements.every((s) => s.startLine === 1)).toBe(true);
  });

  it('returns nothing for comments and whitespace', () => {
    expect(parseSql('-- nothing\n /* here */ ')).toEqual([]);
    expect(splitSqlChunks(';;;')).toEqual([]);
  });

  it('strips comments without touching string contents', () => {
    expect(stripSqlComments("SELECT '-- not a comment' -- real\n, 1 /* block */")).toBe("SELECT '-- not a comment' \n, 1  ");
  });

  it('handles CRLF line endings', () => {
    const statements = parseSql('ALTER TABLE a ADD COLUMN x int;\r\nCREATE INDEX i ON a (x);');
    expect(statements[0]?.startLine).toBe(1);
    expect(statements[1]?.startLine).toBe(2);
  });

  it('keeps backslash-escaped quotes inside E-strings', () => {
    const statements = parseSql("SELECT E'it\\'s; still one string'; SELECT 2;");
    expect(statements).toHaveLength(2);
    expect(statements[0]?.raw).toContain("it\\'s; still one string");
    expect(statements[1]?.normalized).toBe('SELECT 2');
    expect(stripSqlComments("SELECT E'-- not a comment';")).toBe("SELECT E'-- not a comment';");
    expect(parseSql("SELECT E'line\\nbreak'; SELECT 2;")).toHaveLength(2);
  });

  it('skips COPY ... FROM stdin data until a lone \\. line', () => {
    const sql = [
      'COPY users (id, name) FROM stdin;',
      '1\talice',
      '2\t; DROP TABLE users;',
      '\\.',
      'ALTER TABLE users ADD COLUMN x int;',
    ].join('\n');
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements.some((s) => /drop\s+table/i.test(s.normalized))).toBe(false);
    expect(statements[1]?.command).toBe('ALTER TABLE');
    expect(statements[1]?.startLine).toBe(5);

    // Only an actual COPY ... FROM stdin statement starts a data block.
    expect(parseSql("SELECT 'copy t from stdin';\nALTER TABLE t ADD COLUMN y int;")).toHaveLength(2);
    expect(parseSql('COPY t TO stdout;\nSELECT 1;')).toHaveLength(2);
  });

  it('ignores FROM stdin inside COPY string literals and requires unindented \\.', () => {
    const fileCopy = "COPY users FROM '/tmp/from stdin.csv'; SELECT 1;";
    expect(parseSql(fileCopy).map((s) => s.normalized)).toEqual([
      "COPY users FROM '/tmp/from stdin.csv'",
      'SELECT 1',
    ]);

    const whereCopy = "COPY users FROM '/tmp/x.csv' WHERE note = 'from stdin'; SELECT 1;";
    expect(parseSql(whereCopy).map((s) => s.normalized)).toEqual([
      "COPY users FROM '/tmp/x.csv' WHERE note = 'from stdin'",
      'SELECT 1',
    ]);

    const indentedTerminator = [
      'COPY users (id) FROM stdin;',
      '1',
      '  \\.',
      'DROP TABLE users;',
      '\\.',
      'SELECT 1;',
    ].join('\n');
    const stmts = parseSql(indentedTerminator);
    expect(stmts).toHaveLength(2);
    expect(stmts[1]?.normalized).toBe('SELECT 1');
    expect(stmts[1]?.startLine).toBe(6);

    const crlfTerminator = 'COPY users (id) FROM stdin;\r\n1\r\n\\.\r\nSELECT 1;\r\n';
    const crlfStmts = parseSql(crlfTerminator);
    expect(crlfStmts).toHaveLength(2);
    expect(crlfStmts[1]?.normalized).toBe('SELECT 1');
    expect(crlfStmts[1]?.startLine).toBe(4);
  });

  it('records exact character offsets even when comments repeat a statement verbatim', () => {
    const sql = '-- CREATE INDEX i1 ON a (x)\nCREATE INDEX i1 ON a (x);\nSELECT 1;';
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(sql.slice(statements[0]!.startOffset, statements[0]!.endOffset)).toBe(statements[0]!.raw);
    expect(statements[0]!.startOffset).toBe(sql.indexOf('\n') + 1);
    expect(sql.slice(statements[1]!.startOffset, statements[1]!.endOffset)).toBe('SELECT 1');
  });

  it('keeps BEGIN ATOMIC function bodies in one statement', () => {
    const sql = [
      'CREATE FUNCTION f() RETURNS int LANGUAGE sql',
      'BEGIN ATOMIC',
      '  SELECT CASE WHEN true THEN 1 END;',
      '  SELECT 2;',
      'END;',
      'ALTER TABLE t ADD COLUMN x int;',
    ].join('\n');
    const statements = parseSql(sql);
    expect(statements).toHaveLength(2);
    expect(statements[0]?.command).toBe('CREATE FUNCTION');
    expect(statements[0]?.normalized).toContain('END');
    expect(statements[0]?.inTransaction).toBe(false);
    expect(statements[1]?.command).toBe('ALTER TABLE');
    expect(statements[1]?.startLine).toBe(6);
  });

  it('does not treat BEGIN ATOMIC or its END as transaction control', () => {
    const sql = [
      'BEGIN;',
      'CREATE FUNCTION f() RETURNS int LANGUAGE sql BEGIN ATOMIC SELECT 1; END;',
      'COMMIT;',
      'ALTER TABLE t ADD COLUMN y int;',
    ].join('\n');
    const statements = parseSql(sql);
    expect(statements.map((s) => s.command)).toEqual(['BEGIN', 'CREATE FUNCTION', 'COMMIT', 'ALTER TABLE']);
    expect(statements[1]?.inTransaction).toBe(true);
    expect(statements[3]?.inTransaction).toBe(false);
  });

  it('extracts object names including schema qualification', () => {
    expect(parseSql('ALTER TABLE public.users ADD COLUMN x int;')[0]?.objectName).toBe('public.users');
    expect(parseSql('CREATE INDEX i ON public.orders (id);')[0]?.objectName).toBe('public.orders');
    expect(parseSql('ALTER TABLE "public"."user events" ADD COLUMN x int;')[0]?.objectName).toBe('public.user events');
    expect(parseSql('CREATE TABLE IF NOT EXISTS public.users (id int);')[0]?.objectName).toBe('public.users');
    expect(parseSql('CREATE UNLOGGED TABLE temp_events (id int);')[0]?.objectName).toBe('temp_events');
    expect(parseSql('INSERT INTO audit_log SELECT * FROM events;')[0]?.objectName).toBe('audit_log');
    expect(parseSql('CREATE EXTENSION IF NOT EXISTS pgcrypto;')[0]?.objectName).toBe('pgcrypto');
  });
});
