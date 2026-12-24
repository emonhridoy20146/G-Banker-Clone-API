ALTER TABLE "users" ADD COLUMN "is_platform_admin" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- The Super Admin users of the first organisation own the install.
UPDATE "users" SET "is_platform_admin" = true
WHERE "org_id" = (SELECT min("id") FROM "organizations")
  AND "role_id" IN (SELECT "id" FROM "roles" WHERE "is_super_admin");
