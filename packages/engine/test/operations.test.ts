import { describe, expect, it } from 'vitest';
import { extractAllOperations, isVolatileDefault, parseSql, splitTopLevel } from '@locklint/engine';

function ops(sql: string) {
  return extractAllOperations(parseSql(sql));
}

describe('operation extraction', () => {
  it('splits multiple ALTER TABLE actions', () => {
    const result = ops('ALTER TABLE users ADD COLUMN a int, ADD COLUMN b text, DROP COLUMN c;');
    expect(result).toHaveLength(3);
    expect(result.every((o) => o.table === 'users')).toBe(true);
    expect(result[0]?.details.actionCount).toBe(3);
  });

  it('splits only at top-level commas', () => {
    expect(splitTopLevel('a numeric(10,2), b text, c check (x in (1,2))', ',')).toHaveLength(3);
  });

  it('detects NOT NULL and default metadata on added columns', () => {
    const [op] = ops("ALTER TABLE t ADD COLUMN x text NOT NULL DEFAULT 'free';");
    expect(op?.kind).toBe('add_column');
    expect(op?.details.notNull).toBe(true);
    expect(op?.details.hasDefault).toBe(true);
    expect(op?.details.volatileDefault).toBe(false);
  });

  it('classifies volatile defaults', () => {
    expect(isVolatileDefault('gen_random_uuid()')).toBe(true);
    expect(isVolatileDefault('random()')).toBe(true);
    expect(isVolatileDefault('nextval(\'seq\')')).toBe(true);
    expect(isVolatileDefault('my_custom_fn()')).toBe(true);
    expect(isVolatileDefault('now()')).toBe(false);
    expect(isVolatileDefault('42')).toBe(false);
    expect(isVolatileDefault("'now()'")).toBe(false);
  });

  it('reads foreign keys, CHECK constraints and NOT VALID', () => {
    const [fk] = ops('ALTER TABLE orders ADD CONSTRAINT fk FOREIGN KEY (customer_id) REFERENCES customers (id);');
    expect(fk?.kind).toBe('add_constraint');
    expect(fk?.constraintName).toBe('fk');
    expect(fk?.details.constraintType).toBe('foreign_key');
    expect(fk?.details.notValid).toBe(false);
    expect(fk?.details.referencingTable).toBe('customers');

    const [check] = ops('ALTER TABLE t ADD CONSTRAINT c CHECK (x > 0) NOT VALID;');
    expect(check?.details.constraintType).toBe('check');
    expect(check?.details.notValid).toBe(true);
  });

  it('detects USING INDEX on unique constraints', () => {
    const [op] = ops('ALTER TABLE t ADD CONSTRAINT uq UNIQUE USING INDEX uq_idx;');
    expect(op?.details.usingIndex).toBe(true);
  });

  it('parses CREATE INDEX variants', () => {
    const [plain] = ops('CREATE INDEX idx ON orders (customer_id);');
    expect(plain?.details.concurrently).toBe(false);
    expect(plain?.details.unique).toBe(false);
    expect(plain?.table).toBe('orders');

    const [concurrent] = ops('CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS uq ON users USING btree (email) WHERE active;');
    expect(concurrent?.details.concurrently).toBe(true);
    expect(concurrent?.details.unique).toBe(true);
    expect(concurrent?.details.method).toBe('btree');
    expect(concurrent?.details.partial).toBe(true);
    expect(concurrent?.indexName).toBe('uq');
  });

  it('parses DML shape', () => {
    expect(ops('UPDATE t SET x = 1;')[0]?.details.hasWhere).toBe(false);
    expect(ops('UPDATE t SET x = 1 WHERE id = 1;')[0]?.details.hasWhere).toBe(true);
    expect(ops('UPDATE t SET x = 1 WHERE id = 1 LIMIT 10;')[0]?.details.hasLimit).toBe(true);
    expect(ops('INSERT INTO stats SELECT * FROM events;')[0]?.details.insertSelect).toBe(true);
  });

  it('parses maintenance and partition operations', () => {
    expect(ops('VACUUM FULL t;')[0]?.details.vacuumFull).toBe(true);
    expect(ops('CLUSTER t USING idx;')[0]?.details.cluster).toBe(true);
    expect(ops('REINDEX TABLE CONCURRENTLY t;')[0]?.details.concurrently).toBe(true);
    expect(ops('ALTER TABLE t ATTACH PARTITION p FOR VALUES IN (1);')[0]?.kind).toBe('attach_partition');
    expect(ops('ALTER TABLE t DETACH PARTITION p CONCURRENTLY;')[0]?.details.detachConcurrently).toBe(true);
    expect(ops('ALTER TABLE t SET TABLESPACE fast;')[0]?.details.setTablespace).toBe(true);
  });

  it('parses column type changes', () => {
    const [op] = ops('ALTER TABLE events ALTER COLUMN id TYPE bigint USING id::bigint;');
    expect(op?.kind).toBe('alter_type');
    expect(op?.details.toType).toBe('bigint');
    expect(op?.details.hasWhere).toBe(true);
  });

  it('extracts CREATE TABLE AS and extensions', () => {
    expect(ops('CREATE TABLE stats AS SELECT * FROM events;')[0]?.details.createTableAs).toBe(true);
    expect(ops('CREATE EXTENSION pg_stat_statements;')[0]?.kind).toBe('create_extension');
  });

  it('returns no operations for transaction control', () => {
    expect(ops('BEGIN; COMMIT; SET lock_timeout = \'5s\';')).toEqual([]);
  });

  it('supports optional COLUMN keyword and SET DATA TYPE syntax', () => {
    const [added] = ops('ALTER TABLE users ADD plan text NOT NULL;');
    expect(added?.kind).toBe('add_column');
    expect(added?.column).toBe('plan');
    expect(added?.details.notNull).toBe(true);

    const [dropped] = ops('ALTER TABLE users DROP legacy_flag;');
    expect(dropped?.kind).toBe('drop_column');
    expect(dropped?.column).toBe('legacy_flag');

    const [renamed] = ops('ALTER TABLE users RENAME email TO email_address;');
    expect(renamed?.kind).toBe('rename');
    expect(renamed?.column).toBe('email');

    const [typed] = ops('ALTER TABLE events ALTER COLUMN id SET DATA TYPE bigint;');
    expect(typed?.kind).toBe('alter_type');
    expect(typed?.details.toType).toBe('bigint');
  });

  it('does not confuse WHERE or LIMIT inside string literals with SQL clauses', () => {
    const [upd] = ops("UPDATE users SET note = 'where did it go';");
    expect(upd?.details.hasWhere).toBe(false);

    const [del] = ops("DELETE FROM logs WHERE reason = 'rate limit exceeded';");
    expect(del?.details.hasWhere).toBe(true);
    expect(del?.details.hasLimit).toBe(false);
  });

  it('does not read NOT NULL out of a CHECK body', () => {
    const [op] = ops('ALTER TABLE users ADD COLUMN email text CHECK (email IS NOT NULL);');
    expect(op?.kind).toBe('add_column');
    expect(op?.details.notNull).toBe(false);
    expect(op?.details.hasDefault).toBe(false);

    const [real] = ops('ALTER TABLE users ADD COLUMN email text NOT NULL CHECK (email <> \'\');');
    expect(real?.details.notNull).toBe(true);
  });

  it('preserves the raw default expression instead of blanking string literals', () => {
    const [op] = ops("ALTER TABLE t ADD COLUMN c text DEFAULT nextval('s');");
    expect(op?.details.defaultExpression).toBe("nextval('s')");
    expect(op?.details.volatileDefault).toBe(true);

    const [nested] = ops("ALTER TABLE t ADD COLUMN c text DEFAULT coalesce('a', 'b') NOT NULL;");
    expect(nested?.details.defaultExpression).toBe("coalesce('a', 'b')");
    expect(nested?.details.notNull).toBe(true);
  });

  it('respects E-string escapes when splitting and reading defaults', () => {
    expect(splitTopLevel("a int, b text DEFAULT E'it\\'s, ok', c int", ',')).toHaveLength(3);
    const [op] = ops("ALTER TABLE t ADD COLUMN c text DEFAULT E'it\\'s not null';");
    expect(op?.details.notNull).toBe(false);
    expect(op?.details.defaultExpression).toBe("E'it\\'s not null'");
  });

  it('models serial as an implicit volatile default plus NOT NULL', () => {
    const [op] = ops('ALTER TABLE users ADD COLUMN id serial;');
    expect(op?.details.notNull).toBe(true);
    expect(op?.details.hasDefault).toBe(true);
    expect(op?.details.volatileDefault).toBe(true);
    expect(op?.details.defaultExpression).toContain('nextval(');

    const [big] = ops('ALTER TABLE users ADD COLUMN id bigserial;');
    expect(big?.details.notNull).toBe(true);
    expect(big?.details.volatileDefault).toBe(true);
  });

  it('does not treat ON DELETE SET DEFAULT as a column default', () => {
    const [op] = ops('ALTER TABLE t ADD COLUMN c int NOT NULL REFERENCES u(id) ON DELETE SET DEFAULT;');
    expect(op?.details.notNull).toBe(true);
    expect(op?.details.hasDefault).toBe(false);
    expect(op?.details.defaultExpression).toBeUndefined();
  });

  it('parses inline UNIQUE, PRIMARY KEY and REFERENCES like ADD CONSTRAINT', () => {
    const summary = (sql: string) =>
      ops(sql).map((op) => ({
        kind: op.kind,
        column: op.column,
        constraintType: op.details.constraintType,
        constraintName: op.constraintName,
        notNull: op.details.notNull,
        hasDefault: op.details.hasDefault,
        volatileDefault: op.details.volatileDefault,
        defaultExpression: op.details.defaultExpression,
        referencingTable: op.details.referencingTable,
        notValid: op.details.notValid,
        usingIndex: op.details.usingIndex,
      }));

    expect(summary('ALTER TABLE users ADD COLUMN email text UNIQUE;')).toEqual(
      summary('ALTER TABLE users ADD COLUMN email text, ADD CONSTRAINT users_email_key UNIQUE (email);'),
    );
    expect(summary('ALTER TABLE users ADD COLUMN id int PRIMARY KEY;')).toEqual(
      summary('ALTER TABLE users ADD COLUMN id int NOT NULL, ADD CONSTRAINT users_id_pkey PRIMARY KEY (id);'),
    );
    expect(summary('ALTER TABLE orders ADD COLUMN customer_id int REFERENCES customers (id);')).toEqual(
      summary(
        'ALTER TABLE orders ADD COLUMN customer_id int, ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES customers (id);',
      ),
    );
    expect(summary('ALTER TABLE users ADD COLUMN id serial;')).toEqual(
      summary("ALTER TABLE users ADD COLUMN id integer NOT NULL DEFAULT nextval('users_id_seq'::regclass);"),
    );
  });

  it('recognizes LOCK without the TABLE keyword', () => {
    const [locked] = ops('LOCK users IN SHARE MODE;');
    expect(locked?.table).toBe('users');
    expect(locked?.details.explicitLock).toBe('SHARE');
  });

  it('handles constraint keywords inside defaults, GENERATED BY DEFAULT, and LOCK TABLE mode edge cases', () => {
    const [withLiteral] = ops("ALTER TABLE t ADD COLUMN c text DEFAULT 'not null' NOT NULL;");
    expect(withLiteral?.details.hasDefault).toBe(true);
    expect(withLiteral?.details.notNull).toBe(true);

    const [withNullDefault] = ops('ALTER TABLE t ADD COLUMN c text DEFAULT NULL;');
    expect(withNullDefault?.details.hasDefault).toBe(true);
    expect(withNullDefault?.details.defaultExpression).toBe('NULL');

    const [identity] = ops('ALTER TABLE t ADD COLUMN id int GENERATED BY DEFAULT AS IDENTITY;');
    expect(identity?.details.identity).toBe(true);
    expect(identity?.details.hasDefault).toBe(false);

    const [locked] = ops('LOCK TABLE public.in IN SHARE MODE NOWAIT;');
    expect(locked?.details.explicitLock).toBe('SHARE');
  });
});
