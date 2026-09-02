/**
 * syncSchema — fully automatic schema drift detector and fixer.
 *
 * No manual declarations needed. On every deploy this script:
 *   1. Scans every backend/src/routes/*.js file
 *   2. Extracts every (table, column) pair from INSERT and UPDATE statements
 *   3. Parses schema.sql to discover the intended type for each column
 *   4. Falls back to smart type inference by column-name convention if not found
 *   5. Checks information_schema.columns in the live DB
 *   6. Issues ALTER TABLE … ADD COLUMN IF NOT EXISTS for anything missing
 *
 * To add a new column: just write it in the route INSERT/UPDATE — no other step.
 */

const fs   = require('fs');
const path = require('path');

// ── Column names that are always DB-managed or auth-injected ─────────────────
const SKIP_COLS = new Set([
  'id', 'created_at', 'updated_at', 'school_id', 'password_hash',
  'token_hash', 'expires_at', 'is_current',
]);

// ── SQL keywords that appear after SET col= but aren't real columns ──────────
const SQL_KEYWORDS = new Set([
  'where', 'and', 'or', 'not', 'null', 'true', 'false',
  'now', 'coalesce', 'case', 'when', 'then', 'else', 'end',
  'select', 'from', 'join', 'left', 'inner', 'on', 'group', 'by',
  'order', 'limit', 'offset', 'having', 'distinct', 'count', 'sum',
  'avg', 'min', 'max', 'returning', 'exists', 'in', 'like', 'ilike',
  'between', 'is', 'as', 'set', 'values', 'update', 'insert', 'delete',
  'into', 'table', 'begin', 'commit', 'rollback', 'extract', 'date_part',
  'interval', 'cast', 'current_date', 'current_timestamp', 'gen_random_uuid',
  'uuid_generate_v4', 'greatest', 'least', 'nullif', 'substring', 'trim',
  'lower', 'upper', 'concat', 'format', 'to_char', 'to_date', 'to_timestamp',
  'array_agg', 'json_agg', 'jsonb_build_object', 'row_number', 'over',
  'partition', 'rank', 'dense_rank', 'filter', 'do', 'nothing', 'conflict',
]);

// ── Smart type inference by column name convention ───────────────────────────
function inferType(col) {
  if (col === 'status')                                              return "VARCHAR(30) DEFAULT 'active'";
  if (col === 'notes' || col === 'description' || col === 'address' || col === 'html') return 'TEXT';
  if (col === 'is_active' || col === 'is_system')                   return 'BOOLEAN DEFAULT true';
  if (/^is_|^has_|^can_|^allow_/.test(col))                        return 'BOOLEAN DEFAULT false';
  if (col.endsWith('_at') || col === 'archived_at')                 return 'TIMESTAMP';
  if (col.endsWith('_date') || col === 'date')                      return 'DATE';
  if (col.endsWith('_id'))                                          return 'UUID';
  if (/allowance|salary|amount|cost|price|fee|balance|total|gross|net|paye|napsa/.test(col)) return 'DECIMAL(12,2) DEFAULT 0';
  if (/quantity|qty|stock|count|level|order/.test(col))             return 'NUMERIC(10,2) DEFAULT 0';
  if (/number|num|code|nrc/.test(col))                              return 'VARCHAR(50)';
  if (/phone|mobile/.test(col))                                     return 'VARCHAR(30)';
  if (col === 'priority')                                           return "VARCHAR(20) DEFAULT 'normal'";
  if (col === 'category' || col === 'type')                         return 'VARCHAR(50)';
  if (col === 'unit')                                               return "VARCHAR(30) DEFAULT 'piece'";
  if (col === 'location')                                           return 'VARCHAR(200)';
  if (col === 'url' || col.endsWith('_url'))                        return 'TEXT';
  if (col === 'config' || col.endsWith('_json'))                    return 'JSONB DEFAULT \'{}\'';
  return 'VARCHAR(200)';
}

// ── Step 1: scan route files for INSERT/UPDATE column references ─────────────
function scanRouteFiles() {
  const routesDir = path.join(__dirname, '..', 'src', 'routes');
  const refs = new Map(); // "table.col" -> true

  const files = fs.existsSync(routesDir)
    ? fs.readdirSync(routesDir).filter(f => f.endsWith('.js'))
    : [];

  for (const file of files) {
    const src = fs.readFileSync(path.join(routesDir, file), 'utf8');

    // Extract INSERT INTO table (col, col, ...) VALUES
    const insertRe = /INSERT\s+INTO\s+(\w+)\s*\(\s*([\w\s,]+?)\s*\)\s*(?:VALUES|SELECT)/gi;
    let m;
    while ((m = insertRe.exec(src)) !== null) {
      const table = m[1].toLowerCase();
      const cols  = m[2].split(',').map(s => s.trim().toLowerCase()).filter(s => /^\w+$/.test(s));
      for (const col of cols) {
        if (!SKIP_COLS.has(col)) refs.set(`${table}.${col}`, true);
      }
    }

    // Extract UPDATE table SET col=$N, col2=COALESCE(...), ... WHERE
    // We capture everything from SET to the first WHERE (single-line or multi-line).
    const updateRe = /UPDATE\s+(\w+)\s+SET\s+([\s\S]+?)\s+WHERE\b/gi;
    while ((m = updateRe.exec(src)) !== null) {
      const table     = m[1].toLowerCase();
      const setClause = m[2];
      // Find word before each = that isn't a SQL keyword
      const colRe = /\b([a-z_][a-z0-9_]*)\s*=/gi;
      let cm;
      while ((cm = colRe.exec(setClause)) !== null) {
        const col = cm[1].toLowerCase();
        if (!SKIP_COLS.has(col) && !SQL_KEYWORDS.has(col)) {
          refs.set(`${table}.${col}`, true);
        }
      }
    }
  }

  return refs;
}

// ── Step 2: parse schema.sql for column type definitions ─────────────────────
function parseSchemaTypes() {
  const schemaPath = path.join(__dirname, '..', 'schema.sql');
  const typeMap = new Map(); // "table.col" -> "TYPE definition"

  if (!fs.existsSync(schemaPath)) return typeMap;

  const src = fs.readFileSync(schemaPath, 'utf8');

  // Match each CREATE TABLE block (greedy between parens, stops at ;)
  const tableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(\w+)\s*\(([\s\S]+?)\)\s*;/gi;
  let tm;
  while ((tm = tableRe.exec(src)) !== null) {
    const table = tm[1].toLowerCase();
    const body  = tm[2];

    for (const rawLine of body.split('\n')) {
      const line = rawLine.trim().replace(/,\s*$/, '').replace(/\s*--.*$/, '');
      if (!line) continue;

      // Skip constraint lines
      if (/^(CONSTRAINT|PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CHECK)\b/i.test(line)) continue;

      // Column line: identifier followed by a type keyword
      const colMatch = line.match(
        /^(\w+)\s+((?:VARCHAR|TEXT|UUID|INTEGER|INT|BIGINT|SMALLINT|DECIMAL|NUMERIC|BOOLEAN|BOOL|TIMESTAMP|DATE|JSONB|JSON|FLOAT|DOUBLE\s+PRECISION|SERIAL|REAL)[\w\s(),.'"-]*)/i
      );
      if (!colMatch) continue;

      const col  = colMatch[1].toLowerCase();
      // Strip trailing constraint keywords to get just the type + default
      const defn = colMatch[2]
        .replace(/\s*(REFERENCES|CHECK|UNIQUE|PRIMARY)\b.*/i, '')
        .trim();

      typeMap.set(`${table}.${col}`, defn);
    }
  }

  return typeMap;
}

// ── Main exported function ───────────────────────────────────────────────────
async function syncSchema(client) {
  const refs     = scanRouteFiles();
  const typeMap  = parseSchemaTypes();

  if (refs.size === 0) {
    console.log('[syncSchema] No route column references found — nothing to sync.');
    return;
  }

  const tables = [...new Set([...refs.keys()].map(k => k.split('.')[0]))];

  // Fetch every existing column for the relevant tables in one query
  const existing = await client.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = ANY($1)
  `, [tables]);

  const existingSet = new Set(existing.rows.map(r => `${r.table_name}.${r.column_name}`));

  // Determine what's missing
  const missing = [...refs.keys()].filter(key => !existingSet.has(key));

  if (missing.length === 0) {
    console.log('[syncSchema] All referenced columns present in DB — nothing to add.');
    return;
  }

  // Group by table
  const byTable = {};
  for (const key of missing) {
    const [table, col] = key.split('.');
    // Skip if the table itself doesn't exist yet (CREATE TABLE handles that separately)
    if (!tables.includes(table)) continue;
    if (!byTable[table]) byTable[table] = [];
    const defn = typeMap.get(key) || inferType(col);
    byTable[table].push({ col, defn });
  }

  for (const [table, cols] of Object.entries(byTable)) {
    // Verify the table actually exists before altering it
    const tableExists = await client.query(
      `SELECT 1 FROM information_schema.tables WHERE table_schema='public' AND table_name=$1`,
      [table]
    );
    if (!tableExists.rows.length) {
      console.log(`[syncSchema] Table "${table}" doesn't exist yet — skipping.`);
      continue;
    }

    const additions = cols
      .map(({ col, defn }) => `ADD COLUMN IF NOT EXISTS ${col} ${defn}`)
      .join(', ');
    console.log(`[syncSchema] ALTER TABLE ${table}: adding ${cols.map(c => c.col).join(', ')}`);
    try {
      await client.query(`ALTER TABLE ${table} ${additions};`);
    } catch (err) {
      // Log but don't crash — a bad type inference shouldn't block the server.
      console.error(`[syncSchema] Failed to alter ${table}:`, err.message);
    }
  }

  console.log(`[syncSchema] Done — processed ${missing.length} missing column(s) across ${Object.keys(byTable).length} table(s).`);
}

module.exports = { syncSchema };
