import koffi from 'koffi';

// Electron 34 has no node:sqlite. Windows ships SQLite (winsqlite3.dll), so call
// it through koffi, already used elsewhere in the main process. Opening the
// database read-only lets SQLite itself apply WAL, locking and snapshots.
type SqliteApi = {
  open: (filename: string, ppDb: Buffer, flags: number, vfs: null) => number;
  close: (db: unknown) => number;
  busyTimeout: (db: unknown, milliseconds: number) => number;
  prepare: (db: unknown, sql: string, length: number, ppStmt: Buffer, tail: null) => number;
  bindText: (stmt: unknown, index: number, value: string, length: number, destructor: number) => number;
  step: (stmt: unknown) => number;
  columnCount: (stmt: unknown) => number;
  columnInt64: (stmt: unknown, column: number) => number | bigint;
  finalize: (stmt: unknown) => number;
};

const SQLITE_OK = 0;
const SQLITE_ROW = 100;
const SQLITE_READONLY = 1;
const SQLITE_TRANSIENT = -1;

let api: SqliteApi | null = null;

function getApi(): SqliteApi {
  if (api) return api;
  const library = koffi.load('winsqlite3.dll');
  api = {
    open: library.func('int sqlite3_open_v2(const char *filename, void *ppDb, int flags, const char *zVfs)'),
    close: library.func('int sqlite3_close_v2(void *db)'),
    busyTimeout: library.func('int sqlite3_busy_timeout(void *db, int milliseconds)'),
    prepare: library.func('int sqlite3_prepare_v2(void *db, const char *sql, int length, void *ppStmt, void *tail)'),
    bindText: library.func('int sqlite3_bind_text(void *stmt, int index, const char *value, int length, intptr_t destructor)'),
    step: library.func('int sqlite3_step(void *stmt)'),
    columnCount: library.func('int sqlite3_column_count(void *stmt)'),
    columnInt64: library.func('int64_t sqlite3_column_int64(void *stmt, int column)'),
    finalize: library.func('int sqlite3_finalize(void *stmt)'),
  };
  return api;
}

function check(code: number): void {
  if (code !== SQLITE_OK) throw new Error(`SQLite read failed: ${code}`);
}

/** Runs one read-only aggregate query and returns its four integer columns. */
export async function readTokenStatsSqlite(dbPath: string, sql: string, parameters: string[]): Promise<number[]> {
  if (process.platform !== 'win32') throw new Error('Windows SQLite reader unavailable.');
  if (parameters.length !== 2) throw new Error('Token statistics query expects two parameters.');

  const sqlite = getApi();
  const dbPointer = koffi.alloc('uint8', 8);
  const statementPointer = koffi.alloc('uint8', 8);
  let db: unknown = null;
  let statement: unknown = null;
  try {
    check(sqlite.open(dbPath, dbPointer, SQLITE_READONLY, null));
    db = koffi.decode(dbPointer, 'void *');
    check(sqlite.busyTimeout(db, 3000));
    check(sqlite.prepare(db, sql, -1, statementPointer, null));
    statement = koffi.decode(statementPointer, 'void *');
    if (sqlite.columnCount(statement) !== 4) throw new Error('Unexpected SQLite column count.');
    for (const [index, parameter] of parameters.entries()) {
      check(sqlite.bindText(statement, index + 1, parameter, parameter.length, SQLITE_TRANSIENT));
    }
    if (sqlite.step(statement) !== SQLITE_ROW) throw new Error('Missing aggregate row.');
    const row: number[] = [];
    for (let column = 0; column < 4; column += 1) {
      const value = Number(sqlite.columnInt64(statement, column));
      if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid SQLite token statistics.');
      row.push(value);
    }
    return row;
  } finally {
    if (statement) sqlite.finalize(statement);
    if (db) sqlite.close(db);
    koffi.free(dbPointer);
    koffi.free(statementPointer);
  }
}
