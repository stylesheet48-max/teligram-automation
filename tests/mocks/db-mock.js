// A small Drizzle-like query builder backed by Node's built-in sqlite
// (node:sqlite, in-memory). It implements only the SDK surface documented in
// docs/tgcloud-sdk.md that LinkFlow Bot uses:
//   table/column builders, select/insert/update/delete, $count and operators.
// Rows are returned/encoded like the real SDK: camelCase JS properties,
// timestamp columns as Date, boolean columns as boolean, json as objects.

import { DatabaseSync } from 'node:sqlite';

const sqlite = new DatabaseSync(':memory:');
const createdTables = new Set();
const registeredTables = new Map();

// ---------- SQL template ----------

function makeSqlObject(strings, values) {
  return { __sql: true, strings, values };
}

export function sql(strings, ...values) {
  if (Array.isArray(strings) && Object.prototype.hasOwnProperty.call(strings, 'raw')) {
    return makeSqlObject(Array.from(strings), values);
  }
  return makeSqlObject([String(strings)], []);
}
sql.raw = (text) => ({ __raw: true, text: String(text) });

// ---------- Columns & tables ----------

class Column {
  constructor(name, kind, opts = {}) {
    this.__col = true;
    this.name = name;
    this.kind = kind;
    this.mode = opts.mode || null;
    this._pk = false;
    this._autoInc = false;
    this._notNull = false;
    this._unique = false;
    this._hasDefault = false;
    this._default = undefined;
    this.table = null;
    this.prop = null;
  }
  primaryKey(opts = {}) {
    this._pk = true;
    this._autoInc = Boolean(opts && opts.autoIncrement);
    return this;
  }
  notNull() { this._notNull = true; return this; }
  unique() { this._unique = true; return this; }
  default(value) { this._hasDefault = true; this._default = value; return this; }
}

export function integer(name, opts = {}) { return new Column(name, 'integer', opts); }
export function text(name) { return new Column(name, 'text'); }
export function real(name) { return new Column(name, 'real'); }
export function boolean(name) { return new Column(name, 'boolean'); }
export function json(name) { return new Column(name, 'json'); }

export function index(name) {
  return { __indexObj: true, name, cols: [], on(...cols) { this.cols = cols.flat(); return this; } };
}
export function uniqueIndex(name) {
  return { __indexObj: true, __unique: true, name, cols: [], on(...cols) { this.cols = cols.flat(); return this; } };
}

export function table(name, columns, extras = null) {
  const t = { __table: true, __name: name, __columns: [], __indexes: [] };
  for (const [prop, col] of Object.entries(columns)) {
    col.prop = prop;
    col.table = t;
    t[prop] = col;
    t.__columns.push(col);
  }
  if (typeof extras === 'function') {
    const defs = extras(t) || {};
    for (const def of Object.values(defs)) {
      if (def && def.__indexObj) t.__indexes.push(def);
    }
  }
  registeredTables.set(name, t);
  return t;
}

// ---------- value encoding/decoding ----------

const SQL_TYPES = { integer: 'INTEGER', text: 'TEXT', real: 'REAL', boolean: 'INTEGER', json: 'TEXT' };

function renderDefault(col) {
  if (col._default && col._default.__sql) {
    return compileSql(col._default, { params: [] }).sql;
  }
  if (col._default && col._default.__raw) return col._default.text;
  const v = col._default;
  if (v === null || v === undefined) return 'NULL';
  if (typeof v === 'number') return String(v);
  if (typeof v === 'boolean') return v ? '1' : '0';
  return `'${String(v).replace(/'/g, "''")}'`;
}

function encodeValue(col, value) {
  if (value === null || value === undefined) return null;
  if (!col) {
    if (value instanceof Date) return Math.floor(value.getTime() / 1000);
    if (typeof value === 'boolean') return value ? 1 : 0;
    return value;
  }
  switch (col.kind) {
    case 'boolean':
      if (typeof value !== 'boolean') {
        if (value === 1 || value === 0) return value;
        if (value === 'true') return 1;
        if (value === 'false') return 0;
        throw new TypeError(`Column ${col.name} expects a boolean, got ${typeof value}`);
      }
      return value ? 1 : 0;
    case 'integer':
      if (col.mode === 'timestamp') {
        if (value instanceof Date) return Math.floor(value.getTime() / 1000);
        if (typeof value === 'number') return Math.floor(value);
        if (typeof value === 'string') {
          const ms = new Date(value).getTime();
          if (Number.isNaN(ms)) throw new TypeError(`Invalid date for ${col.name}`);
          return Math.floor(ms / 1000);
        }
        throw new TypeError(`Column ${col.name} expects a Date, got ${typeof value}`);
      }
      if (typeof value === 'boolean') return value ? 1 : 0;
      return value;
    case 'json':
      if (typeof value === 'string') return value;
      return JSON.stringify(value);
    default:
      if (typeof value === 'object' && !(value instanceof Uint8Array)) {
        throw new TypeError(`Column ${col.name} expects a scalar, got object`);
      }
      return value;
  }
}

function decodeValue(col, value) {
  if (value === null || value === undefined) return null;
  switch (col.kind) {
    case 'boolean':
      return value === 1 || value === true || value === '1';
    case 'integer':
      if (col.mode === 'timestamp') return new Date(Number(value) * 1000);
      return Number(value);
    case 'real':
      return Number(value);
    case 'json':
      try { return JSON.parse(value); } catch { return null; }
    default:
      return value;
  }
}

function decodeRow(rawRow, decoders = {}) {
  const out = {};
  for (const [key, val] of Object.entries(rawRow)) {
    const col = decoders[key];
    out[key] = col ? decodeValue(col, val) : val;
  }
  return out;
}

// ---------- expression compilation ----------

function colOf(expr) {
  return expr && expr.__col ? expr : null;
}

function compileSql(frag, ctx) {
  let out = '';
  for (let i = 0; i < frag.strings.length; i += 1) {
    out += frag.strings[i];
    if (i < frag.values.length) {
      const v = frag.values[i];
      if (v && v.__col) out += `"${v.name}"`;
      else if (v && v.__sql) out += compileSql(v, ctx).sql;
      else if (v && v.__raw) out += v.text;
      else {
        ctx.params.push(encodeValue(null, v));
        out += '?';
      }
    }
  }
  return { sql: out };
}

function compileValue(value, ctx, colHint) {
  if (value === null || value === undefined) return 'NULL';
  if (value.__col) return `"${value.name}"`;
  if (value.__sql) return compileSql(value, ctx).sql;
  if (value.__raw) return value.text;
  if (value.__expr) return compile(value, ctx);
  ctx.params.push(encodeValue(colHint || null, value));
  return '?';
}

function compile(expr, ctx) {
  if (expr === null || expr === undefined) return '1 = 1';
  if (expr.__col) return `"${expr.name}"`;
  if (expr.__sql) return compileSql(expr, ctx).sql;
  if (expr.__raw) return expr.text;

  switch (expr.kind) {
    case 'and':
    case 'or': {
      const parts = (expr.items || []).filter((x) => x !== undefined && x !== null).map((x) => compile(x, ctx));
      if (parts.length === 0) return expr.kind === 'and' ? '1 = 1' : '0 = 1';
      return `(${parts.join(expr.kind === 'and' ? ' AND ' : ' OR ')})`;
    }
    case 'not':
      return `(NOT (${compile(expr.item, ctx)}))`;
    case 'isNull':
      return `(${compile(expr.left, ctx)} IS NULL)`;
    case 'isNotNull':
      return `(${compile(expr.left, ctx)} IS NOT NULL)`;
    case 'in':
    case 'notin': {
      const values = expr.values || [];
      const left = compile(expr.left, ctx);
      if (values.length === 0) return expr.kind === 'in' ? '0 = 1' : '1 = 1';
      const col = colOf(expr.left);
      const placeholders = values.map((v) => {
        ctx.params.push(encodeValue(col, v));
        return '?';
      });
      return `(${left} ${expr.kind === 'in' ? 'IN' : 'NOT IN'} (${placeholders.join(', ')}))`;
    }
    case 'between':
    case 'notBetween': {
      const left = compile(expr.left, ctx);
      const col = colOf(expr.left);
      ctx.params.push(encodeValue(col, expr.a));
      ctx.params.push(encodeValue(col, expr.b));
      return `(${left} ${expr.kind === 'between' ? 'BETWEEN' : 'NOT BETWEEN'} ? AND ?)`;
    }
    case 'bin': {
      const left = compile(expr.left, ctx);
      const hint = colOf(expr.left) || colOf(expr.right);
      const right = compileValue(expr.right, ctx, hint);
      return `(${left} ${expr.op} ${right})`;
    }
    case 'add':
    case 'sub':
    case 'mul': {
      const op = expr.kind === 'add' ? '+' : expr.kind === 'sub' ? '-' : '*';
      return `(${compile(expr.left, ctx)} ${op} ${compileValue(expr.right, ctx, colOf(expr.left))})`;
    }
    default:
      throw new Error(`Unsupported expression kind: ${expr.kind}`);
  }
}

// ---------- operators ----------

const binOp = (op) => (left, right) => ({ __expr: true, kind: 'bin', op, left, right });
export const eq = binOp('=');
export const ne = binOp('<>');
export const gt = binOp('>');
export const gte = binOp('>=');
export const lt = binOp('<');
export const lte = binOp('<=');
export const like = binOp('LIKE');
export const notLike = binOp('NOT LIKE');

export const isNull = (left) => ({ __expr: true, kind: 'isNull', left });
export const isNotNull = (left) => ({ __expr: true, kind: 'isNotNull', left });

export const and = (...items) => ({ __expr: true, kind: 'and', items: items.flat(Infinity) });
export const or = (...items) => ({ __expr: true, kind: 'or', items: items.flat(Infinity) });
export const not = (item) => ({ __expr: true, kind: 'not', item });
export const inArray = (left, values) => ({ __expr: true, kind: 'in', left, values: Array.isArray(values) ? values : [] });
export const notInArray = (left, values) => ({ __expr: true, kind: 'notin', left, values: Array.isArray(values) ? values : [] });
export const between = (left, a, b) => ({ __expr: true, kind: 'between', left, a, b });
export const notBetween = (left, a, b) => ({ __expr: true, kind: 'notBetween', left, a, b });

export const asc = (col) => ({ __order: 'asc', col });
export const desc = (col) => ({ __order: 'desc', col });

export const count = (col) => sql`count(${col ?? sql.raw('*')})`;
export const sum = (col) => sql`sum(${col})`;
export const avg = (col) => sql`avg(${col})`;
export const min = (col) => sql`min(${col})`;
export const max = (col) => sql`max(${col})`;

// ---------- DDL ----------

function ensureTable(t) {
  if (!t || !t.__table) throw new Error('A database table is required');
  if (createdTables.has(t.__name)) return;
  const defs = t.__columns.map((col) => {
    let d = `"${col.name}" ${SQL_TYPES[col.kind] || 'TEXT'}`;
    if (col._pk) d += col._autoInc ? ' PRIMARY KEY AUTOINCREMENT' : ' PRIMARY KEY';
    else {
      if (col._notNull) d += ' NOT NULL';
      if (col._unique) d += ' UNIQUE';
      if (col._hasDefault) d += ` DEFAULT ${renderDefault(col)}`;
    }
    if (col._pk && col._unique) d += ' UNIQUE';
    return d;
  });
  sqlite.exec(`CREATE TABLE IF NOT EXISTS "${t.__name}" (${defs.join(', ')})`);
  for (const idx of t.__indexes) {
    sqlite.exec(
      `CREATE ${idx.__unique ? 'UNIQUE ' : ''}INDEX IF NOT EXISTS "${idx.name}" ON "${t.__name}" (${idx.cols.map((c) => `"${c.name}"`).join(', ')})`,
    );
  }
  createdTables.add(t.__name);
}

export function __resetDatabase() {
  const rows = sqlite.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").all();
  for (const row of rows) sqlite.exec(`DROP TABLE IF EXISTS "${row.name}"`);
  createdTables.clear();
}

export function __rawSqlite() {
  return sqlite;
}

// ---------- SELECT ----------

class SelectBuilder {
  constructor(projection) {
    this._projection = projection || null;
    this._table = null;
    this._where = [];
    this._order = [];
    this._group = [];
    this._having = [];
    this._limit = null;
    this._offset = null;
    this._distinct = false;
  }
  from(t) { this._table = t; return this; }
  where(...conds) { this._where.push(...conds.flat()); return this; }
  orderBy(...orders) { this._order.push(...orders.flat()); return this; }
  groupBy(...cols) { this._group.push(...cols.flat()); return this; }
  having(...conds) { this._having.push(...conds.flat()); return this; }
  limit(n) { this._limit = n; return this; }
  offset(n) { this._offset = n; return this; }
  distinct() { this._distinct = true; return this; }

  _run(mode) {
    const t = this._table;
    if (!t || !t.__table) throw new Error('select().from(table) requires a table');
    ensureTable(t);
    const ctx = { params: [] };
    const decoders = {};
    let projectionSql;
    if (this._projection && typeof this._projection === 'object') {
      const parts = [];
      for (const [alias, expr] of Object.entries(this._projection)) {
        if (expr && expr.__col) {
          parts.push(`"${expr.name}" AS "${alias}"`);
          decoders[alias] = expr;
        } else {
          const compiled = compile(expr, ctx);
          parts.push(`${compiled} AS "${alias}"`);
        }
      }
      projectionSql = parts.join(', ');
    } else {
      projectionSql = t.__columns.map((col) => {
        decoders[col.prop] = col;
        return `"${col.name}" AS "${col.prop}"`;
      }).join(', ');
    }

    let q = `SELECT ${this._distinct ? 'DISTINCT ' : ''}${projectionSql} FROM "${t.__name}"`;
    if (this._where.length > 0) {
      q += ` WHERE ${this._where.map((c) => compile(c, ctx)).join(' AND ')}`;
    }
    if (this._group.length > 0) {
      q += ` GROUP BY ${this._group.map((col) => (col && col.__col ? `"${col.name}"` : compile(col, ctx))).join(', ')}`;
    }
    if (this._having.length > 0) {
      q += ` HAVING ${this._having.map((c) => compile(c, ctx)).join(' AND ')}`;
    }
    if (this._order.length > 0) {
      q += ` ORDER BY ${this._order.map((o) => `${compile(o.col, ctx)} ${o.__order === 'desc' ? 'DESC' : 'ASC'}`).join(', ')}`;
    }
    if (mode === 'get') {
      q += ' LIMIT 1';
    } else {
      if (this._limit !== null && this._limit !== undefined) {
        if (!Number.isInteger(this._limit) || this._limit < 0) throw new Error('limit must be a non-negative integer');
        q += ` LIMIT ${this._limit}`;
      }
      if (this._offset !== null && this._offset !== undefined) {
        if (this._offset === 0 && this._limit === null) {
          // SQLite requires LIMIT before OFFSET
          q += ' LIMIT -1';
        }
        q += ` OFFSET ${Number(this._offset)}`;
      }
    }

    const stmt = sqlite.prepare(q);
    const rows = stmt.all(...ctx.params).map((row) => decodeRow(row, decoders));
    if (mode === 'get') return rows.length > 0 ? rows[0] : null;
    if (mode === 'values') {
      return rows.map((row) => Object.values(row));
    }
    return rows;
  }

  all() { return this._run('all'); }
  get() { return this._run('get'); }
  values() { return this._run('values'); }
  then(resolve, reject) { return this.all().then(resolve, reject); }
  catch(reject) { return this.all().catch(reject); }
  finally(fn) { return this.all().finally(fn); }
}

// ---------- INSERT ----------

function normalizeTarget(target) {
  if (target === undefined || target === null) return null;
  const list = Array.isArray(target) ? target : [target];
  return list.map((c) => (c && c.__col ? c.name : String(c)));
}

class InsertBuilder {
  constructor(t) {
    this._table = t;
    this._rows = null;
    this._conflict = null;
    this._returning = null;
  }
  values(v) {
    this._rows = Array.isArray(v) ? v : [v];
    return this;
  }
  onConflictDoNothing(cfg = {}) {
    this._conflict = { type: 'nothing', target: normalizeTarget(cfg && cfg.target) };
    return this;
  }
  onConflictDoUpdate(cfg = {}) {
    this._conflict = { type: 'update', target: normalizeTarget(cfg && cfg.target), set: (cfg && cfg.set) || {} };
    return this;
  }
  returning(sel) {
    this._returning = sel === undefined ? true : sel;
    return this;
  }

  _returningSql() {
    const t = this._table;
    if (!this._returning) return { sql: '', decoders: {} };
    if (this._returning === true) {
      const decoders = {};
      const cols = t.__columns.map((c) => { decoders[c.prop] = c; return `"${c.name}" AS "${c.prop}"`; });
      return { sql: ` RETURNING ${cols.join(', ')}`, decoders };
    }
    const parts = [];
    const decoders = {};
    for (const [alias, col] of Object.entries(this._returning)) {
      parts.push(`"${col.name}" AS "${alias}"`);
      decoders[alias] = col;
    }
    return { sql: ` RETURNING ${parts.join(', ')}`, decoders };
  }

  run() {
    const t = this._table;
    ensureTable(t);
    if (!this._rows || this._rows.length === 0) throw new Error('insert().values() requires at least one row');
    const results = [];
    const { sql: returningSql, decoders } = this._returningSql();

    // Group rows by their key signature so batches with different key sets work.
    const groups = new Map();
    for (const row of this._rows) {
      if (!row || typeof row !== 'object') throw new Error('insert values must be objects');
      for (const key of Object.keys(row)) {
        if (!t[key] || !t[key].__col) throw new Error(`Unknown column "${key}" on table "${t.__name}"`);
      }
      const sig = Object.keys(row).sort().join(',');
      if (!groups.has(sig)) groups.set(sig, []);
      groups.get(sig).push(row);
    }

    for (const rows of groups.values()) {
      const keys = Object.keys(rows[0]);
      const cols = keys.map((k) => t[k]);
      const ctx = { params: [] };
      const tuples = rows.map((row) => `(${keys.map((key) => {
        ctx.params.push(encodeValue(t[key], row[key]));
        return '?';
      }).join(', ')})`);
      let q = `INSERT INTO "${t.__name}" (${keys.map((k) => `"${t[k].name}"`).join(', ')}) VALUES ${tuples.join(', ')}`;
      if (this._conflict) {
        const targetSql = this._conflict.target && this._conflict.target.length > 0
          ? ` (${this._conflict.target.map((n) => `"${n}"`).join(', ')})`
          : '';
        if (this._conflict.type === 'nothing') {
          q += ` ON CONFLICT${targetSql} DO NOTHING`;
        } else {
          const set = this._conflict.set || {};
          const assigns = Object.entries(set).map(([key, value]) => {
            const col = t[key];
            if (!col) throw new Error(`Unknown column "${key}" in onConflictDoUpdate set`);
            if (value && value.__sql) return `"${col.name}" = ${compileSql(value, ctx).sql}`;
            ctx.params.push(encodeValue(col, value));
            return `"${col.name}" = ?`;
          });
          q += ` ON CONFLICT${targetSql} DO UPDATE SET ${assigns.join(', ')}`;
        }
      }
      q += returningSql;
      const stmt = sqlite.prepare(q);
      if (this._returning) {
        const rowsOut = stmt.all(...ctx.params).map((r) => decodeRow(r, decoders));
        if (Array.isArray(this._returning === true ? [] : this._returning) || true) {
          results.push(...rowsOut);
        }
      } else {
        stmt.run(...ctx.params);
      }
    }
    if (!this._returning) return { rowsAffected: this._rows.length, lastInsertRowid: 0, rows: [] };
    return results;
  }

  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  catch(reject) { return Promise.resolve().then(() => this.run()).catch(reject); }
}

// ---------- UPDATE ----------

class UpdateBuilder {
  constructor(t) {
    this._table = t;
    this._set = null;
    this._where = [];
  }
  set(obj) { this._set = obj && typeof obj === 'object' ? obj : {}; return this; }
  where(...conds) { this._where.push(...conds.flat()); return this; }

  run() {
    const t = this._table;
    ensureTable(t);
    const ctx = { params: [] };
    const keys = Object.keys(this._set || {});
    if (keys.length === 0) throw new Error('update().set() requires at least one column');
    const assigns = keys.map((key) => {
      const col = t[key];
      if (!col || !col.__col) throw new Error(`Unknown column "${key}" on table "${t.__name}"`);
      ctx.params.push(encodeValue(col, this._set[key]));
      return `"${col.name}" = ?`;
    });
    let q = `UPDATE "${t.__name}" SET ${assigns.join(', ')}`;
    if (this._where.length > 0) q += ` WHERE ${this._where.map((c) => compile(c, ctx)).join(' AND ')}`;
    const res = sqlite.prepare(q).run(...ctx.params);
    return { rowsAffected: Number(res.changes), lastInsertRowid: Number(res.lastInsertRowid || 0), rows: [] };
  }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  catch(reject) { return Promise.resolve().then(() => this.run()).catch(reject); }
}

// ---------- DELETE ----------

class DeleteBuilder {
  constructor(t) { this._table = t; this._where = []; }
  where(...conds) { this._where.push(...conds.flat()); return this; }
  run() {
    const t = this._table;
    ensureTable(t);
    const ctx = { params: [] };
    let q = `DELETE FROM "${t.__name}"`;
    if (this._where.length > 0) q += ` WHERE ${this._where.map((c) => compile(c, ctx)).join(' AND ')}`;
    const res = sqlite.prepare(q).run(...ctx.params);
    return { rowsAffected: Number(res.changes), lastInsertRowid: 0, rows: [] };
  }
  then(resolve, reject) { return Promise.resolve().then(() => this.run()).then(resolve, reject); }
  catch(reject) { return Promise.resolve().then(() => this.run()).catch(reject); }
}

// ---------- db object ----------

export function createDb() {
  return {
    select(projection) { return new SelectBuilder(projection); },
    insert(t) { return new InsertBuilder(t); },
    update(t) { return new UpdateBuilder(t); },
    delete(t) { return new DeleteBuilder(t); },

    async $count(t, where) {
      ensureTable(t);
      const ctx = { params: [] };
      let q = `SELECT count(*) AS "c" FROM "${t.__name}"`;
      const conds = [];
      if (where !== undefined && where !== null) {
        if (Array.isArray(where)) conds.push(...where);
        else conds.push(where);
      }
      const compiled = conds.filter(Boolean).map((c) => compile(c, ctx));
      if (compiled.length > 0) q += ` WHERE ${compiled.join(' AND ')}`;
      const row = sqlite.prepare(q).get(...ctx.params);
      return Number(row ? row.c : 0);
    },

    async run(query, params) {
      if (query && query.__sql) {
        const ctx = { params: [] };
        const compiled = compileSql(query, ctx);
        return sqlite.prepare(compiled.sql).run(...ctx.params);
      }
      return sqlite.prepare(String(query)).run(...(params || []));
    },
    async all(query, params) {
      if (query && query.__sql) {
        const ctx = { params: [] };
        const compiled = compileSql(query, ctx);
        return sqlite.prepare(compiled.sql).all(...ctx.params);
      }
      return sqlite.prepare(String(query)).all(...(params || []));
    },
    async get(query, params) {
      if (query && query.__sql) {
        const ctx = { params: [] };
        const compiled = compileSql(query, ctx);
        const row = sqlite.prepare(compiled.sql).get(...ctx.params);
        return row || null;
      }
      const row = sqlite.prepare(String(query)).get(...(params || []));
      return row || null;
    },
    async values(query, params) {
      if (query && query.__sql) {
        const ctx = { params: [] };
        const compiled = compileSql(query, ctx);
        return sqlite.prepare(compiled.sql).all(...ctx.params).map((r) => Object.values(r));
      }
      return sqlite.prepare(String(query)).all(...(params || [])).map((r) => Object.values(r));
    },
  };
}
