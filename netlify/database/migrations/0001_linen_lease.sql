-- AeroSparkle Linen Lease schema
-- Dedicated domain. Does not alter laundry booking tables.
-- Timestamps UTC; display Asia/Kuala_Lumpur. Money in integer sen.

CREATE EXTENSION IF NOT EXISTS pgcrypto;

CREATE TABLE IF NOT EXISTS sequences (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  value INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS feature_flags (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  enabled BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS settings (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  value JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  role_name TEXT NOT NULL,
  customer_id TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  is_superadmin BOOLEAN NOT NULL DEFAULT FALSE,
  password_hash TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS customers (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),
  account_name TEXT NOT NULL,
  phone TEXT,
  linen_lease_eligible BOOLEAN NOT NULL DEFAULT FALSE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS customer_locations (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  name TEXT NOT NULL,
  address_line TEXT,
  city TEXT,
  postcode TEXT,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_product_categories (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_products (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  sku TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category_id TEXT NOT NULL REFERENCES linen_product_categories(id),
  size TEXT,
  colour TEXT,
  grade TEXT,
  default_lease_price_sen INTEGER NOT NULL DEFAULT 0,
  replacement_price_sen INTEGER NOT NULL DEFAULT 0,
  damage_price_sen INTEGER NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS linen_inventory_locations (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  kind TEXT NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_inventory_balances (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  bucket TEXT NOT NULL,
  location_id TEXT,
  customer_location_id TEXT,
  vehicle_job_id TEXT,
  quantity INTEGER NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  UNIQUE (product_id, bucket, location_id, customer_location_id, vehicle_job_id)
);

CREATE TABLE IF NOT EXISTS linen_inventory_transactions (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  quantity INTEGER NOT NULL CHECK (quantity > 0),
  from_bucket TEXT,
  to_bucket TEXT NOT NULL,
  from_location_id TEXT,
  to_location_id TEXT,
  from_customer_location_id TEXT,
  to_customer_location_id TEXT,
  from_vehicle_job_id TEXT,
  to_vehicle_job_id TEXT,
  reason TEXT NOT NULL,
  notes TEXT,
  bag_id TEXT,
  batch_id TEXT,
  evidence_ids JSONB,
  source_type TEXT,
  source_id TEXT,
  actor_id TEXT,
  status TEXT NOT NULL DEFAULT 'posted',
  idempotency_key TEXT,
  reversed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS linen_inv_tx_idem
  ON linen_inventory_transactions (idempotency_key)
  WHERE idempotency_key IS NOT NULL AND status = 'posted';

CREATE TABLE IF NOT EXISTS linen_batches (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  product_id TEXT REFERENCES linen_products(id),
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_bags (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  status TEXT NOT NULL DEFAULT 'clean',
  job_id TEXT,
  customer_id TEXT,
  barcode TEXT,
  qr_code TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_bag_contents (
  id TEXT PRIMARY KEY,
  bag_id TEXT NOT NULL REFERENCES linen_bags(id),
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  quantity INTEGER NOT NULL CHECK (quantity >= 0),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Future individual towel tracking. Unused in MVP.
CREATE TABLE IF NOT EXISTS linen_serialized_assets (
  id TEXT PRIMARY KEY,
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  serial TEXT NOT NULL UNIQUE,
  barcode TEXT,
  qr_code TEXT,
  status TEXT NOT NULL DEFAULT 'inactive',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_lease_contracts (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  customer_location_id TEXT NOT NULL REFERENCES customer_locations(id),
  status TEXT NOT NULL DEFAULT 'draft',
  start_date DATE NOT NULL,
  billing_cycle TEXT NOT NULL,
  custom_billing_days INTEGER,
  service_frequency TEXT NOT NULL,
  preferred_weekdays JSONB,
  preferred_time TEXT,
  service_charge_sen INTEGER NOT NULL DEFAULT 0,
  emergency_fee_sen INTEGER NOT NULL DEFAULT 0,
  deposit_required_sen INTEGER NOT NULL DEFAULT 0,
  minimum_commitment_months INTEGER NOT NULL DEFAULT 0,
  auto_renew BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT,
  pause_from DATE,
  pause_to DATE,
  cancelled_at TIMESTAMPTZ,
  cancellation_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS linen_lease_contract_items (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES linen_lease_contracts(id),
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  contracted_qty INTEGER NOT NULL CHECK (contracted_qty >= 0),
  assigned_qty INTEGER NOT NULL DEFAULT 0,
  unit_lease_price_sen INTEGER NOT NULL,
  replacement_price_sen INTEGER NOT NULL,
  damage_price_sen INTEGER NOT NULL,
  billing_frequency TEXT,
  effective_from DATE,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS linen_lease_price_history (
  id TEXT PRIMARY KEY,
  contract_item_id TEXT NOT NULL REFERENCES linen_lease_contract_items(id),
  unit_lease_price_sen INTEGER NOT NULL,
  replacement_price_sen INTEGER NOT NULL,
  damage_price_sen INTEGER NOT NULL,
  effective_from DATE NOT NULL,
  changed_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_exchange_schedules (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES linen_lease_contracts(id),
  frequency TEXT NOT NULL,
  weekdays JSONB,
  time TEXT NOT NULL,
  interval_days INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_exchange_jobs (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contract_id TEXT NOT NULL REFERENCES linen_lease_contracts(id),
  customer_id TEXT NOT NULL REFERENCES customers(id),
  customer_location_id TEXT NOT NULL REFERENCES customer_locations(id),
  type TEXT NOT NULL,
  stage TEXT NOT NULL,
  status TEXT NOT NULL,
  exception TEXT,
  scheduled_at TIMESTAMPTZ NOT NULL,
  scheduled_date DATE NOT NULL,
  scheduled_time TEXT,
  assigned_rider_id TEXT,
  allocation_status TEXT NOT NULL DEFAULT 'not_allocated',
  notes TEXT,
  departed_at TIMESTAMPTZ,
  arrived_at TIMESTAMPTZ,
  collected_at TIMESTAMPTZ,
  delivered_at TIMESTAMPTZ,
  returned_at TIMESTAMPTZ,
  reconciled_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  idempotency_key TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ
);

CREATE UNIQUE INDEX IF NOT EXISTS linen_jobs_scheduled_unique
  ON linen_exchange_jobs (contract_id, type, scheduled_at)
  WHERE type = 'scheduled' AND status <> 'cancelled';

CREATE TABLE IF NOT EXISTS linen_exchange_items (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES linen_exchange_jobs(id),
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  expected_collect INTEGER NOT NULL DEFAULT 0,
  expected_deliver INTEGER NOT NULL DEFAULT 0,
  actual_collect INTEGER,
  actual_deliver INTEGER,
  reserved_qty INTEGER NOT NULL DEFAULT 0,
  shortage_qty INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_exchange_bags (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES linen_exchange_jobs(id),
  bag_id TEXT NOT NULL REFERENCES linen_bags(id),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (job_id, bag_id)
);

CREATE TABLE IF NOT EXISTS linen_customer_balances (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL REFERENCES customers(id),
  customer_location_id TEXT NOT NULL REFERENCES customer_locations(id),
  product_id TEXT NOT NULL REFERENCES linen_products(id),
  contracted_qty INTEGER NOT NULL DEFAULT 0,
  at_customer INTEGER NOT NULL DEFAULT 0,
  in_transit_to_customer INTEGER NOT NULL DEFAULT 0,
  awaiting_collection INTEGER NOT NULL DEFAULT 0,
  collected_dirty INTEGER NOT NULL DEFAULT 0,
  missing INTEGER NOT NULL DEFAULT 0,
  damaged INTEGER NOT NULL DEFAULT 0,
  variance INTEGER NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ,
  UNIQUE (customer_location_id, product_id)
);

CREATE TABLE IF NOT EXISTS linen_discrepancies (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  customer_id TEXT NOT NULL,
  customer_location_id TEXT,
  contract_id TEXT,
  job_id TEXT,
  product_id TEXT NOT NULL,
  expected_qty INTEGER NOT NULL,
  actual_qty INTEGER NOT NULL,
  difference INTEGER NOT NULL,
  reason TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  notes TEXT,
  resolved_by TEXT,
  resolved_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_damage_reports (
  id TEXT PRIMARY KEY,
  contract_id TEXT,
  job_id TEXT,
  customer_id TEXT,
  customer_location_id TEXT,
  product_id TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  damage_type TEXT,
  severity TEXT NOT NULL,
  chargeable BOOLEAN NOT NULL DEFAULT FALSE,
  photos JSONB,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_service_requests (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  contract_id TEXT,
  type TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'submitted',
  notes TEXT,
  payload JSONB,
  review_notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_billing_periods (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES linen_lease_contracts(id),
  type TEXT NOT NULL,
  period_start DATE NOT NULL,
  period_end DATE NOT NULL,
  status TEXT NOT NULL,
  total_sen INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (contract_id, period_start, period_end, type)
);

CREATE TABLE IF NOT EXISTS linen_charges (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  contract_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  type TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  quantity INTEGER,
  description TEXT,
  source_type TEXT,
  source_id TEXT,
  billing_period_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS linen_deposits (
  id TEXT PRIMARY KEY,
  contract_id TEXT NOT NULL REFERENCES linen_lease_contracts(id),
  required_sen INTEGER NOT NULL,
  paid_sen INTEGER NOT NULL DEFAULT 0,
  held_sen INTEGER NOT NULL DEFAULT 0,
  applied_sen INTEGER NOT NULL DEFAULT 0,
  refunded_sen INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_batches (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'MYR',
  status TEXT NOT NULL,
  source TEXT NOT NULL DEFAULT 'linen_lease',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_batch_items (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES payment_batches(id),
  charge_id TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payments (
  id TEXT PRIMARY KEY,
  batch_id TEXT NOT NULL REFERENCES payment_batches(id),
  customer_id TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'MYR',
  status TEXT NOT NULL,
  gateway TEXT NOT NULL DEFAULT 'eghl',
  payment_id TEXT NOT NULL,
  txn_id TEXT,
  checkout JSONB,
  paid_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payment_callbacks (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  txn_id TEXT,
  status TEXT,
  payload JSONB,
  idempotency_key TEXT UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS receipts (
  id TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  number TEXT NOT NULL UNIQUE,
  issued_at TIMESTAMPTZ NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS credits (
  id TEXT PRIMARY KEY,
  customer_id TEXT NOT NULL,
  amount_sen INTEGER NOT NULL,
  reason TEXT,
  created_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS handover_confirmations (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  status TEXT NOT NULL,
  photos JSONB,
  notes TEXT,
  response_notes TEXT,
  dispute_reason TEXT,
  evidence_ids JSONB,
  requested_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  audience TEXT,
  user_id TEXT,
  customer_id TEXT,
  title TEXT,
  body TEXT,
  data JSONB,
  channel TEXT,
  status TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  entity_type TEXT,
  entity_id TEXT,
  content_type TEXT,
  data_base64 TEXT,
  uploaded_by TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_events (
  id TEXT PRIMARY KEY,
  actor_id TEXT,
  actor_email TEXT,
  action TEXT NOT NULL,
  entity_type TEXT,
  entity_id TEXT,
  before JSONB,
  after JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS idempotency_keys (
  id TEXT PRIMARY KEY,
  key TEXT NOT NULL UNIQUE,
  actor_id TEXT,
  response_json JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS blackout_dates (
  id TEXT PRIMARY KEY,
  date DATE NOT NULL,
  contract_id TEXT,
  reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_balances_product ON linen_inventory_balances (product_id, bucket);
CREATE INDEX IF NOT EXISTS idx_jobs_date ON linen_exchange_jobs (scheduled_date, status);
CREATE INDEX IF NOT EXISTS idx_charges_customer ON linen_charges (customer_id, status);
CREATE INDEX IF NOT EXISTS idx_contracts_customer ON linen_lease_contracts (customer_id, status);
