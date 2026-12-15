export interface SampleMigration {
  id: string;
  name: string;
  description: string;
  sql: string;
}

export const SAMPLES: SampleMigration[] = [
  {
    id: 'dangerous-alter',
    name: 'Dangerous ALTER',
    description: 'A classic production lockup: NOT NULL without a default, a type change, and SET NOT NULL.',
    sql: `-- Add billing fields to users
ALTER TABLE users ADD COLUMN plan text NOT NULL;
ALTER TABLE users ALTER COLUMN id TYPE bigint;
ALTER TABLE invoices ALTER COLUMN total SET NOT NULL;
`,
  },
  {
    id: 'index-and-fk',
    name: 'Index + FK',
    description: 'A non-concurrent index build and a foreign key that validates under a write-blocking lock.',
    sql: `CREATE INDEX idx_orders_customer_id ON orders (customer_id);

ALTER TABLE orders
  ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id);
`,
  },
  {
    id: 'safe',
    name: 'Mostly safe',
    description: 'Lock hygiene, a nullable column, a concurrent index, and a NOT VALID foreign key.',
    sql: `SET lock_timeout = '5s';

ALTER TABLE users ADD COLUMN bio text;

CREATE INDEX CONCURRENTLY idx_users_created_at ON users (created_at);

ALTER TABLE orders
  ADD CONSTRAINT orders_customer_fk
  FOREIGN KEY (customer_id) REFERENCES customers (id) NOT VALID;

ALTER TABLE orders VALIDATE CONSTRAINT orders_customer_fk;
`,
  },
  {
    id: 'orm-style',
    name: 'ORM-style migration',
    description: 'What a framework-generated migration often looks like: one transaction, several DDL statements.',
    sql: `BEGIN;

ALTER TABLE subscriptions ADD COLUMN seats integer NOT NULL DEFAULT 1;
ALTER TABLE subscriptions ALTER COLUMN price TYPE numeric(12, 2);
CREATE INDEX idx_subscriptions_account ON subscriptions (account_id);
ALTER TABLE subscriptions RENAME COLUMN plan TO tier;

COMMIT;
`,
  },
  {
    id: 'backfill',
    name: 'Data backfill',
    description: 'An unbounded UPDATE, a long DELETE, and a data-copying INSERT … SELECT.',
    sql: `UPDATE users SET active = true;

DELETE FROM sessions WHERE expired_at < now();

INSERT INTO user_stats (user_id, total)
SELECT user_id, count(*) FROM events GROUP BY user_id;
`,
  },
];
