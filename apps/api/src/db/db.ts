import postgres, { type Sql, type TransactionSql } from 'postgres';

export const DB = Symbol('DB');

export type Tx = TransactionSql<Record<string, never>>;

export interface RequestScope {
  sessionId?: string;
  role: 'applicant' | 'attorney' | 'admin' | 'system';
  orgId?: string;
}

export interface Db {
  sql: Sql;
  /**
   * Runs `fn` in a transaction with row-level-security context set via transaction-local settings.
   * Policies read app.session_id / app.role / app.org_id, so every query in `fn` is confined to the scope.
   */
  withScope<T>(scope: RequestScope, fn: (tx: Tx) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createDb(url: string, max = 10): Db {
  const sql = postgres(url, {
    max,
    idle_timeout: 30,
    connect_timeout: 10,
    prepare: true,
    onnotice: () => {},
    // Never let the driver log query parameters (they may contain personal data).
    debug: false,
  });
  return {
    sql,
    async withScope<T>(scope: RequestScope, fn: (tx: Tx) => Promise<T>): Promise<T> {
      return sql.begin(async (tx) => {
        await tx`
          SELECT set_config('app.session_id', ${scope.sessionId ?? ''}, true),
                 set_config('app.role', ${scope.role}, true),
                 set_config('app.org_id', ${scope.orgId ?? ''}, true)`;
        return fn(tx as unknown as Tx);
      }) as Promise<T>;
    },
    close: () => sql.end({ timeout: 5 }),
  };
}
