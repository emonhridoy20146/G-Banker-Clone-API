-- Extras that the schema builder does not express.
CREATE EXTENSION IF NOT EXISTS pg_trgm;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS members_name_trgm_idx ON members USING gin (name gin_trgm_ops);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS business_days_one_open_uq ON business_days (office_id) WHERE status = 'open';--> statement-breakpoint
ALTER TABLE vouchers ADD CONSTRAINT vouchers_balanced_ck CHECK (total_debit = total_credit);--> statement-breakpoint
ALTER TABLE voucher_lines ADD CONSTRAINT voucher_lines_one_side_ck CHECK ((debit = 0) <> (credit = 0) AND debit >= 0 AND credit >= 0);--> statement-breakpoint
ALTER TABLE offices ADD CONSTRAINT offices_level_ck CHECK (level BETWEEN 1 AND 4);--> statement-breakpoint
ALTER TABLE acc_charts ADD CONSTRAINT acc_charts_level_ck CHECK (level BETWEEN 1 AND 5);--> statement-breakpoint
ALTER TABLE products ADD CONSTRAINT products_type_ck CHECK (product_type IN ('loan','savings'));--> statement-breakpoint
ALTER TABLE products ADD CONSTRAINT products_method_ck CHECK (sc_calc_method IN ('F','D'));--> statement-breakpoint
ALTER TABLE products ADD CONSTRAINT products_frequency_ck CHECK (payment_frequency IN ('D','W','M'));--> statement-breakpoint
ALTER TABLE members ADD CONSTRAINT members_status_ck CHECK (status IN ('pending','active','rejected','inactive','dropout','expired'));--> statement-breakpoint
ALTER TABLE loans ADD CONSTRAINT loans_status_ck CHECK (status IN ('proposed','approved','rejected','disbursed','paid_off','written_off','transferred'));--> statement-breakpoint
ALTER TABLE loans ADD CONSTRAINT loans_paid_ck CHECK (principal_paid >= 0 AND principal_paid <= principal_amount AND sc_paid >= 0);--> statement-breakpoint
ALTER TABLE savings_accounts ADD CONSTRAINT savings_accounts_status_ck CHECK (status IN ('active','matured','closed'));--> statement-breakpoint
ALTER TABLE savings_accounts ADD CONSTRAINT savings_accounts_balance_ck CHECK (balance >= 0);--> statement-breakpoint
ALTER TABLE business_days ADD CONSTRAINT business_days_status_ck CHECK (status IN ('open','closed'));--> statement-breakpoint
ALTER TABLE role_permissions ADD CONSTRAINT role_permissions_level_ck CHECK (level IN ('readonly','full'));
