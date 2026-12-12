import postgres, { type Sql, type TransactionSql } from 'postgres';

export const DB = Symbol('DB');

export type Tx = TransactionSql<Record<string, never>>;

export type StaffRole = 'attorney' | 'case_manager' | 'rule_editor' | 'rule_approver' | 'admin';
export const STAFF_ROLES: readonly StaffRole[] = ['attorney', 'case_manager', 'rule_editor', 'rule_approver', 'admin'];

export interface RequestScope {
  sessionId?: string;
  /** Coarse actor kind (kept for audit and older policies). */
  role: 'applicant' | 'staff' | 'attorney' | 'admin' | 'system';
  /** Role set checked by app_has_role() in policies. Defaults to [role]. */
  roles?: readonly string[];
  staffId?: string;
  orgId?: string;
}

export interface Db {
  sql: Sql;
  /**
   * Runs `fn` in a transaction with row-level-security context set via transaction-local settings.
   * Policies read app.session_id / app.role / app.roles / app.staff_id / app.org_id, so every query in `fn` is confined to the scope.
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
                 set_config('app.roles', ${(scope.roles ?? [scope.role]).join(',')}, true),
                 set_config('app.staff_id', ${scope.staffId ?? ''}, true),
                 set_config('app.org_id', ${scope.orgId ?? ''}, true)`;
        return fn(tx as unknown as Tx);
      }) as Promise<T>;
    },
    close: () => sql.end({ timeout: 5 }),
  };
}
