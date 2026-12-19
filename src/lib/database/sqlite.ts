import { type SQL, sql } from "drizzle-orm";
import { SQLiteDialect } from "drizzle-orm/sqlite-core";

export type Row = Record<string, unknown>;
export type Value = string | number | null;
export type Statement = { sql: string; params: Value[] };

/** One D1 database, or a stand-in with the same semantics: statements run one at a time and a batch is atomic. */
export interface Connection {
  all(statement: SQL): Promise<Row[]>;
  batch(statements: readonly SQL[]): Promise<Row[][]>;
}

/** The raw statement interface the data bridge and test backends implement. */
export interface Executor {
  all(statement: Statement): Promise<{ rows: Row[]; changes: number }>;
  batch(statements: readonly Statement[]): Promise<{ rows: Row[]; changes: number }[]>;
}

const dialect = new SQLiteDialect();
const MODIFIER = /^[+-]\d{1,7} (?:seconds|minutes|hours|days)$/;

/** The current UTC time as ISO 8601 text with milliseconds, the only timestamp format the catalog stores. */
export const currentTimestamp = sql.raw(`strftime('%Y-%m-%dT%H:%M:%fZ','now')`);

/** The current UTC time shifted by an SQLite modifier such as `-30 seconds`. */
export function at(modifier: string): SQL {
  if (!MODIFIER.test(modifier)) throw new Error("Invalid time modifier.");
  return sql.raw(`strftime('%Y-%m-%dT%H:%M:%fZ','now','${modifier}')`);
}

/** Whether a JSON array column contains a text value, such as a snapshot ID in `snapshot_ids`. */
export const contains = (array: SQL, value: SQL) =>
  sql`EXISTS (SELECT 1 FROM json_each(${array}) WHERE value=${value})`;

export function bind(value: unknown): Value {
  if (value === null || value === undefined) return null;
  if (typeof value === "boolean") return value ? 1 : 0;
  if (typeof value === "string" || typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  throw new Error("Unsupported SQL parameter.");
}

export function compile(statement: SQL): Statement {
  const query = dialect.sqlToQuery(statement);
  return { sql: query.sql, params: query.params.map(bind) };
}

// JSON columns are text in SQLite. Decode values that are JSON objects or arrays so rows match the shapes Postgres
// returned; plain text columns never start with `{` or `[`.
function decodeValue(value: unknown) {
  if (typeof value !== "string" || !/^[[{]/.test(value)) return value;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return value;
  }
}

export function decodeRow(row: Row): Row {
  return Object.fromEntries(Object.entries(row).map(([key, value]) => [key, decodeValue(value)]));
}

export function connection(executor: Executor): Connection {
  return {
    all: async (statement) => (await executor.all(compile(statement))).rows.map(decodeRow),
    batch: async (statements) =>
      (await executor.batch(statements.map(compile))).map((result) => result.rows.map(decodeRow)),
  };
}

export function d1Executor(database: D1Database): Executor {
  const prepare = (statement: Statement) => database.prepare(statement.sql).bind(...statement.params);
  const result = (value: D1Result<Row>) => ({ rows: value.results ?? [], changes: value.meta.changes ?? 0 });
  return {
    all: async (statement) => result(await prepare(statement).all<Row>()),
    batch: async (statements) =>
      statements.length ? (await database.batch<Row>(statements.map(prepare))).map(result) : [],
  };
}
