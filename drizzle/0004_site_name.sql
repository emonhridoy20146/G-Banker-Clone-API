-- The organisation's own name replaces the placeholder product name and the sample organisation name.
UPDATE "organizations" SET "app_title" = 'Ashar Alo Sarvik Gram Unnoyon Somobay Somiti Limited'
WHERE "app_title" IS NULL OR "app_title" = 'MicroFin Banker';
--> statement-breakpoint
UPDATE "offices" SET "name" = replace("name", 'Demo Samity Ltd.', 'Ashar Alo Sarvik Gram Unnoyon Somobay Somiti Limited')
WHERE "name" LIKE 'Demo Samity Ltd.%';
--> statement-breakpoint
UPDATE "organizations" SET "name" = 'Ashar Alo Sarvik Gram Unnoyon Somobay Somiti Limited'
WHERE "name" = 'Demo Samity Ltd.';
