PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS event_organizations (
  id TEXT PRIMARY KEY,
  organization_type TEXT NOT NULL DEFAULT 'SCHOOL' CHECK (organization_type IN ('SCHOOL','PTO_PTA','TEAM','NONPROFIT','CORPORATE','COMMUNITY','OTHER')),
  name TEXT NOT NULL,
  contact_name TEXT,
  contact_email TEXT,
  contact_phone TEXT,
  notes TEXT,
  status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE','INACTIVE')),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_programs (
  id TEXT PRIMARY KEY,
  organization_id TEXT REFERENCES event_organizations(id),
  slug TEXT NOT NULL UNIQUE,
  public_code TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL DEFAULT 'SCHOOL_APPAREL' CHECK (event_type IN ('SCHOOL_APPAREL','SCHOOL_SUPPLIES','FUNDRAISER','FIELD_DAY','TEAM','REUNION','CORPORATE','COMMUNITY','OTHER')),
  title TEXT NOT NULL,
  subtitle TEXT,
  description TEXT,
  beneficiary_name TEXT,
  status TEXT NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT','REVIEW','OPEN','CLOSED','FULFILLMENT','COMPLETED','ARCHIVED','CANCELLED')),
  visibility TEXT NOT NULL DEFAULT 'PRIVATE_LINK' CHECK (visibility IN ('PRIVATE_LINK','PUBLIC')),
  event_date TEXT,
  order_open_at TEXT,
  order_close_at TEXT,
  fulfillment_date TEXT,
  pickup_instructions TEXT,
  fundraiser_goal_cents INTEGER NOT NULL DEFAULT 0 CHECK (fundraiser_goal_cents >= 0),
  proceeds_type TEXT NOT NULL DEFAULT 'NONE' CHECK (proceeds_type IN ('NONE','FIXED_PER_ITEM','PERCENTAGE')),
  proceeds_value INTEGER NOT NULL DEFAULT 0 CHECK (proceeds_value >= 0),
  event_discount_code TEXT,
  bulk_discount_code TEXT,
  bulk_threshold_qty INTEGER NOT NULL DEFAULT 0 CHECK (bulk_threshold_qty >= 0),
  post_event_discount_code TEXT,
  post_event_coupon_expires_at TEXT,
  hero_image_url TEXT,
  theme_note TEXT,
  pii_retention_days INTEGER NOT NULL DEFAULT 180 CHECK (pii_retention_days BETWEEN 30 AND 730),
  created_by TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_groups (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES event_programs(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  group_type TEXT NOT NULL DEFAULT 'CLASS' CHECK (group_type IN ('CLASS','GRADE','TEAM','DEPARTMENT','HOUSEHOLD','GENERAL','OTHER')),
  coordinator_name TEXT,
  coordinator_email TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(event_id, name)
);

CREATE TABLE IF NOT EXISTS event_catalog_items (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES event_programs(id) ON DELETE CASCADE,
  shopify_variant_id TEXT NOT NULL,
  title TEXT NOT NULL,
  variant_label TEXT NOT NULL DEFAULT '',
  item_type TEXT NOT NULL DEFAULT 'APPAREL' CHECK (item_type IN ('APPAREL','SUPPLY','BUNDLE','DONATION','OTHER')),
  description TEXT,
  image_url TEXT,
  unit_price_cents INTEGER NOT NULL DEFAULT 0 CHECK (unit_price_cents >= 0),
  contribution_cents INTEGER NOT NULL DEFAULT 0 CHECK (contribution_cents >= 0),
  min_qty INTEGER NOT NULL DEFAULT 0 CHECK (min_qty >= 0),
  max_qty INTEGER NOT NULL DEFAULT 20 CHECK (max_qty >= 1),
  bulk_min_qty INTEGER NOT NULL DEFAULT 0 CHECK (bulk_min_qty >= 0),
  bulk_display_price_cents INTEGER CHECK (bulk_display_price_cents IS NULL OR bulk_display_price_cents >= 0),
  sort_order INTEGER NOT NULL DEFAULT 0,
  active INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0,1)),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(event_id, shopify_variant_id, title, variant_label)
);

CREATE TABLE IF NOT EXISTS event_order_intents (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES event_programs(id),
  event_group_id TEXT REFERENCES event_groups(id),
  recipient_label TEXT,
  status TEXT NOT NULL DEFAULT 'CREATED' CHECK (status IN ('CREATED','CHECKOUT_SENT','PAID','PARTIALLY_REFUNDED','REFUNDED','CANCELLED','EXPIRED')),
  discount_code TEXT,
  estimated_total_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_total_cents >= 0),
  paid_total_cents INTEGER CHECK (paid_total_cents IS NULL OR paid_total_cents >= 0),
  refunded_total_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_total_cents >= 0),
  estimated_proceeds_cents INTEGER NOT NULL DEFAULT 0 CHECK (estimated_proceeds_cents >= 0),
  paid_proceeds_cents INTEGER CHECK (paid_proceeds_cents IS NULL OR paid_proceeds_cents >= 0),
  refunded_proceeds_cents INTEGER NOT NULL DEFAULT 0 CHECK (refunded_proceeds_cents >= 0),
  checkout_url TEXT,
  shopify_order_id TEXT,
  shopify_order_number TEXT,
  buyer_name TEXT,
  buyer_email TEXT,
  buyer_phone TEXT,
  privacy_retention_until TEXT,
  late_order_token_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  paid_at TEXT,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_order_lines (
  id TEXT PRIMARY KEY,
  order_intent_id TEXT NOT NULL REFERENCES event_order_intents(id) ON DELETE CASCADE,
  catalog_item_id TEXT NOT NULL REFERENCES event_catalog_items(id),
  shopify_variant_id TEXT NOT NULL,
  item_title TEXT NOT NULL,
  variant_label TEXT,
  quantity INTEGER NOT NULL CHECK (quantity >= 1),
  refunded_quantity INTEGER NOT NULL DEFAULT 0 CHECK (refunded_quantity >= 0),
  unit_price_cents INTEGER NOT NULL CHECK (unit_price_cents >= 0),
  line_total_cents INTEGER NOT NULL CHECK (line_total_cents >= 0),
  contribution_cents INTEGER NOT NULL DEFAULT 0 CHECK (contribution_cents >= 0)
);

CREATE TABLE IF NOT EXISTS event_admin_assignments (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES event_programs(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  role_code TEXT NOT NULL CHECK (role_code IN ('EVENT_ADMIN','EVENT_REPORT_VIEWER','EVENT_FULFILLMENT')),
  valid_from TEXT NOT NULL DEFAULT (datetime('now')),
  valid_to TEXT NOT NULL,
  assigned_by TEXT NOT NULL,
  assignment_reason TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(event_id, user_id, role_code)
);

CREATE TABLE IF NOT EXISTS event_late_order_tokens (
  id TEXT PRIMARY KEY,
  event_id TEXT NOT NULL REFERENCES event_programs(id) ON DELETE CASCADE,
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  max_uses INTEGER NOT NULL DEFAULT 1 CHECK (max_uses >= 1),
  used_count INTEGER NOT NULL DEFAULT 0 CHECK (used_count >= 0),
  created_by TEXT NOT NULL,
  revoked_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS event_webhook_receipts (
  id TEXT PRIMARY KEY,
  shopify_webhook_id TEXT NOT NULL UNIQUE,
  topic TEXT NOT NULL,
  shopify_order_id TEXT,
  order_intent_id TEXT,
  payload_hash TEXT NOT NULL,
  processed_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_event_programs_status ON event_programs(status);
CREATE INDEX IF NOT EXISTS idx_event_programs_org ON event_programs(organization_id);
CREATE INDEX IF NOT EXISTS idx_event_groups_event ON event_groups(event_id);
CREATE INDEX IF NOT EXISTS idx_event_items_event ON event_catalog_items(event_id, active, sort_order);
CREATE INDEX IF NOT EXISTS idx_event_orders_event ON event_order_intents(event_id, status, created_at);
CREATE INDEX IF NOT EXISTS idx_event_orders_group ON event_order_intents(event_group_id, status);
CREATE INDEX IF NOT EXISTS idx_event_lines_order ON event_order_lines(order_intent_id);
CREATE INDEX IF NOT EXISTS idx_event_admin_event ON event_admin_assignments(event_id, valid_to);
CREATE INDEX IF NOT EXISTS idx_event_admin_user ON event_admin_assignments(user_id, valid_to);

INSERT OR IGNORE INTO roles(code,name,description,privilege_level) VALUES
('EVENT_ADMIN','Temporary Event Administrator','Time-bound event operations role. May manage assigned event groups/catalog/order exceptions and view assigned-event reports only.',45),
('EVENT_REPORT_VIEWER','Event Report Viewer','Time-bound read-only access to assigned event reporting.',30),
('EVENT_FULFILLMENT','Event Fulfillment Coordinator','Time-bound access to assigned event packing/pickup reporting without financial or platform administration.',35);

INSERT OR IGNORE INTO permissions(code,module,name,description,risk_level) VALUES
('events.read','EVENTS','Read events','View event programs within authorized scope.','LOW'),
('events.manage','EVENTS','Manage events','Create and modify event programs, groups and catalog mappings.','HIGH'),
('events.publish','EVENTS','Publish event','Open or close public ordering for an event. Super/owner control only.','CRITICAL'),
('events.reports','EVENTS','Read event reports','View assigned event order, class/group and fundraising reports.','MEDIUM'),
('events.admin.assign','EVENTS','Assign event administrators','Create or revoke time-bound event access.','CRITICAL'),
('events.late_order','EVENTS','Issue late-order access','Create time-bound late-order links for assigned events.','HIGH');

INSERT OR IGNORE INTO role_permissions(role_code,permission_code)
SELECT 'SUPER_USER', code FROM permissions WHERE module='EVENTS';

INSERT OR IGNORE INTO role_permissions(role_code,permission_code) VALUES
('OWNER_EXECUTIVE','events.read'),('OWNER_EXECUTIVE','events.manage'),('OWNER_EXECUTIVE','events.publish'),('OWNER_EXECUTIVE','events.reports'),('OWNER_EXECUTIVE','events.admin.assign'),('OWNER_EXECUTIVE','events.late_order');

INSERT OR IGNORE INTO help_articles(id,slug,module,title,summary,audience,body_markdown) VALUES
('help-events-fundraising','events-fundraising','EVENTS','Events & Fundraising Platform','Create private event storefronts, class/group ordering, temporary event admins, Shopify checkout handoff, bulk pricing and fundraiser reporting.','OWNER_EXECUTIVE','# Events & Fundraising Platform\n\nUse Events to create a unique public ordering page for schools, field days, teams, fundraisers, reunions, corporate groups and community programs.\n\nPrivacy defaults: no public school/event directory; no student accounts; no date of birth or student ID; recipient first name/initials are optional. Payment card data is never handled by WorkflowOS. Checkout is handed to Shopify.\n\nRoles: Super User has all-event control. Event Admin, Event Report Viewer and Event Fulfillment assignments are event-scoped and expire automatically.\n\nLifecycle: DRAFT → REVIEW → OPEN → CLOSED → FULFILLMENT → COMPLETED → ARCHIVED. Only Super User/Owner may publish or reopen public ordering.\n\nOrder attribution: each Shopify checkout is tagged with an opaque event order-intent ID so paid-order webhooks can reconcile event, group/class and fundraiser reporting.\n\nLate orders: use expiring late-order links rather than reopening the event for everyone.\n\nFinancial safety: temporary event users cannot change Shopify payments, bank/payout settings, fundraiser financial configuration or global platform settings.');
