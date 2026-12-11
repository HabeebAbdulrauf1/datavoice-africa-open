import { DatabaseSync } from 'node:sqlite';
import type { Fixture } from './fixtures.ts';
import type { GovernanceState, Role } from './governance.ts';
import type { WithdrawalState } from './withdrawal.ts';

export type Authorization = {
  requestId: string;
  datasetId: string;
  purpose: string;
  policyVersion: number;
  expiresAt: number;
  generation?: number;
};

export type DemoSession = {
  id: string;
  researcherKey: string;
  expiresAt: number;
  fixture: Fixture;
  audit: { action: 'issue' | 'retrieve' | 'withdraw'; decision: string; at: number }[];
  contributorKey?: string;
  governance?: GovernanceState;
  governanceKeys: Record<string, Role>;
  handoff?: { key: string; expiresAt: number };
  handoffClaimed?: boolean;
  withdrawal: WithdrawalState;
  passports: Record<string, Authorization>;
};

type Operation = <T>(
  key: string, now: number,
  run: (session: DemoSession | undefined, insert: (session: DemoSession) => boolean) => T,
) => T;

export type SessionStore = { run: Operation; close: () => void };
const capacity = 2000;

function credentialKeys(session: DemoSession) {
  return new Set([
    session.researcherKey, ...Object.keys(session.governanceKeys),
    ...(session.contributorKey ? [session.contributorKey] : []),
    ...(session.handoff ? [session.handoff.key] : []),
  ]);
}

// This adapter supports fixture injection in tests. The executable always opens SQLite.
export function memoryStore(): SessionStore {
  const sessions = new Map<string, DemoSession>();
  return {
    run(key, now, operation) {
      for (const [id, session] of sessions) {
        if (session.expiresAt <= now) sessions.delete(id);
      }
      const session = [...sessions.values()].find(candidate => credentialKeys(candidate).has(key));
      return operation(session, created => {
        if (sessions.size >= capacity) return false;
        sessions.set(created.id, created);
        return true;
      });
    },
    close() {},
  };
}

export function sqliteStore(path: string): SessionStore {
  const db = new DatabaseSync(path);
  try {
    db.exec(`
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 750;
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      PRAGMA secure_delete = ON;
    `);
    const version = Number(db.prepare('PRAGMA user_version').get()?.user_version);
    if (version === 0) {
      db.exec(`
        BEGIN IMMEDIATE;
        CREATE TABLE IF NOT EXISTS sessions (
          id TEXT PRIMARY KEY,
          expires_at INTEGER NOT NULL,
          state TEXT NOT NULL CHECK (json_valid(state))
        ) STRICT;
        CREATE INDEX IF NOT EXISTS sessions_expiry ON sessions(expires_at);
        CREATE TABLE IF NOT EXISTS credentials (
          digest TEXT PRIMARY KEY,
          session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE
        ) STRICT;
        CREATE INDEX IF NOT EXISTS credentials_session ON credentials(session_id);
        PRAGMA user_version = 1;
        COMMIT;
      `);
    } else if (version !== 1) {
      throw new Error('Unsupported SQLite schema');
    }

    const get = db.prepare(`SELECT s.state FROM credentials c JOIN sessions s ON s.id = c.session_id
      WHERE c.digest = ? AND s.expires_at > ?`);
    const purge = db.prepare('DELETE FROM sessions WHERE expires_at <= ?');
    const count = db.prepare('SELECT COUNT(*) AS total FROM sessions');
    const upsert = db.prepare(`INSERT INTO sessions (id, expires_at, state) VALUES (?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET expires_at=excluded.expires_at, state=excluded.state`);
    const removeKey = db.prepare('DELETE FROM credentials WHERE digest = ? AND session_id = ?');
    const addKey = db.prepare('INSERT INTO credentials (digest, session_id) VALUES (?, ?)');

    return {
      run(key, now, operation) {
        db.exec('BEGIN IMMEDIATE');
        try {
          purge.run(now);
          const row = key ? get.get(key, now) : undefined;
          const session = row ? JSON.parse(String(row.state)) as DemoSession : undefined;
          const before = session ? credentialKeys(session) : new Set<string>();
          let saved = session;
          const result = operation(session, created => {
            if (Number(count.get()?.total) >= capacity) return false;
            saved = created;
            return true;
          });
          if (saved) {
            const serialized = JSON.stringify(saved);
            if (serialized !== row?.state) {
              upsert.run(saved.id, saved.expiresAt, serialized);
              const after = credentialKeys(saved);
              for (const prior of before) {
                if (!after.has(prior)) removeKey.run(prior, saved.id);
              }
              for (const next of after) {
                if (!before.has(next)) addKey.run(next, saved.id);
              }
            }
          }
          db.exec('COMMIT');
          return result;
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
      },
      close: () => db.close(),
    };
  } catch (error) {
    db.close();
    throw error;
  }
}
