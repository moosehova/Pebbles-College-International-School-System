/**
 * syncSchema — auto-detects missing columns in the live DB and adds them.
 *
 * Every column the routes actually reference is declared here. On server
 * startup (called from migrate.js → runPatches) this function checks
 * information_schema.columns for each entry and issues ADD COLUMN IF NOT EXISTS
 * for any that are absent. This prevents the "column does not exist" 500s
 * that can happen when a new field is coded before a migration is written.
 *
 * Add a new entry whenever you add a column to a route INSERT/UPDATE.
 * Format: { table, column, definition }
 */

const REQUIRED_COLUMNS = [
  // ── staff ──────────────────────────────────────────────────────────────────
  { table: 'staff', column: 'housing_allowance',      definition: 'DECIMAL(10,2) DEFAULT 0' },
  { table: 'staff', column: 'transport_allowance',    definition: 'DECIMAL(10,2) DEFAULT 0' },
  { table: 'staff', column: 'responsibility_allowance', definition: 'DECIMAL(10,2) DEFAULT 0' },
  { table: 'staff', column: 'nrc_number',             definition: 'VARCHAR(30)' },
  { table: 'staff', column: 'bank_account',           definition: 'VARCHAR(50)' },
  { table: 'staff', column: 'bank_name',              definition: 'VARCHAR(100)' },
  { table: 'staff', column: 'employment_date',        definition: 'DATE' },

  // ── payroll_items ──────────────────────────────────────────────────────────
  { table: 'payroll_items', column: 'housing_allowance',      definition: 'DECIMAL(10,2) DEFAULT 0' },
  { table: 'payroll_items', column: 'transport_allowance',    definition: 'DECIMAL(10,2) DEFAULT 0' },
  { table: 'payroll_items', column: 'responsibility_allowance', definition: 'DECIMAL(10,2) DEFAULT 0' },

  // ── students ───────────────────────────────────────────────────────────────
  { table: 'students', column: 'house',              definition: 'VARCHAR(30)' },
  { table: 'students', column: 'archived_at',        definition: 'TIMESTAMP' },

  // ── fee_invoices ───────────────────────────────────────────────────────────
  { table: 'fee_invoices', column: 'term_id',        definition: 'UUID REFERENCES terms(id) ON DELETE SET NULL' },

  // ── maintenance_requests ───────────────────────────────────────────────────
  { table: 'maintenance_requests', column: 'title',           definition: 'VARCHAR(200)' },
  { table: 'maintenance_requests', column: 'category',        definition: "VARCHAR(50) NOT NULL DEFAULT 'general'" },
  { table: 'maintenance_requests', column: 'priority',        definition: "VARCHAR(20) NOT NULL DEFAULT 'normal'" },
  { table: 'maintenance_requests', column: 'status',          definition: "VARCHAR(30) NOT NULL DEFAULT 'open'" },
  { table: 'maintenance_requests', column: 'contractor_name', definition: 'VARCHAR(150)' },
  { table: 'maintenance_requests', column: 'contractor_phone',definition: 'VARCHAR(30)' },
  { table: 'maintenance_requests', column: 'estimated_cost',  definition: 'NUMERIC(12,2)' },
  { table: 'maintenance_requests', column: 'actual_cost',     definition: 'NUMERIC(12,2)' },
  { table: 'maintenance_requests', column: 'resolved_at',     definition: 'TIMESTAMP' },

  // ── assets ─────────────────────────────────────────────────────────────────
  { table: 'assets', column: 'asset_number',    definition: 'VARCHAR(50)' },
  { table: 'assets', column: 'serial_number',   definition: 'VARCHAR(100)' },
  { table: 'assets', column: 'brand',           definition: 'VARCHAR(100)' },
  { table: 'assets', column: 'model',           definition: 'VARCHAR(100)' },
  { table: 'assets', column: 'warranty_expiry', definition: 'DATE' },
  { table: 'assets', column: 'is_active',       definition: 'BOOLEAN NOT NULL DEFAULT true' },
  { table: 'assets', column: 'purchase_date',   definition: 'DATE' },
  { table: 'assets', column: 'purchase_price',  definition: 'NUMERIC(12,2)' },
  { table: 'assets', column: 'supplier',        definition: 'VARCHAR(150)' },

  // ── store_items ────────────────────────────────────────────────────────────
  { table: 'store_items', column: 'item_code',          definition: 'VARCHAR(50)' },
  { table: 'store_items', column: 'quantity_in_stock',  definition: 'NUMERIC(10,2) NOT NULL DEFAULT 0' },
  { table: 'store_items', column: 'reorder_level',      definition: 'NUMERIC(10,2) NOT NULL DEFAULT 0' },
  { table: 'store_items', column: 'unit_cost',          definition: 'NUMERIC(12,2) NOT NULL DEFAULT 0' },

  // ── purchase_requests ──────────────────────────────────────────────────────
  { table: 'purchase_requests', column: 'total_estimated', definition: 'NUMERIC(12,2)' },
  { table: 'purchase_requests', column: 'approved_by',     definition: 'UUID REFERENCES users(id)' },
  { table: 'purchase_requests', column: 'approved_at',     definition: 'TIMESTAMP' },
];

async function syncSchema(client) {
  // Fetch all existing columns in one query instead of N round-trips
  const existing = await client.query(`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = ANY($1)
  `, [[ ...new Set(REQUIRED_COLUMNS.map(r => r.table)) ]]);

  const existingSet = new Set(existing.rows.map(r => `${r.table_name}.${r.column_name}`));

  const missing = REQUIRED_COLUMNS.filter(r => !existingSet.has(`${r.table}.${r.column}`));

  if (missing.length === 0) {
    console.log('[syncSchema] All columns present — nothing to add.');
    return;
  }

  // Group by table to minimise ALTER TABLE round-trips
  const byTable = {};
  for (const m of missing) {
    if (!byTable[m.table]) byTable[m.table] = [];
    byTable[m.table].push(m);
  }

  for (const [table, cols] of Object.entries(byTable)) {
    const additions = cols.map(c => `ADD COLUMN IF NOT EXISTS ${c.column} ${c.definition}`).join(', ');
    console.log(`[syncSchema] ALTER TABLE ${table}: adding ${cols.map(c => c.column).join(', ')}`);
    await client.query(`ALTER TABLE ${table} ${additions};`);
  }

  console.log(`[syncSchema] Done — added ${missing.length} missing column(s).`);
}

module.exports = { syncSchema };
