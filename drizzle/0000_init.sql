CREATE TABLE "counters" (
	"org_id" bigint NOT NULL,
	"scope" text NOT NULL,
	"key" text NOT NULL,
	"value" bigint DEFAULT 0 NOT NULL,
	CONSTRAINT "counters_org_id_scope_key_pk" PRIMARY KEY("org_id","scope","key")
);
--> statement-breakpoint
CREATE TABLE "files" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "files_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"storage_key" text NOT NULL,
	"url" text,
	"original_name" text,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"kind" text DEFAULT 'document' NOT NULL,
	"owner_table" text,
	"owner_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "files_storage_key_unique" UNIQUE("storage_key")
);
--> statement-breakpoint
CREATE TABLE "geo_countries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_countries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text
);
--> statement-breakpoint
CREATE TABLE "geo_districts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_districts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"division_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_divisions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_divisions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"country_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_unions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_unions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"upazila_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_upazilas" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_upazilas_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"district_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "geo_villages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "geo_villages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"union_id" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "lookups" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "lookups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint,
	"type" text NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "lookups_uq" UNIQUE NULLS NOT DISTINCT("org_id","type","code")
);
--> statement-breakpoint
CREATE TABLE "offices" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "offices_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"level" integer NOT NULL,
	"parent_id" bigint,
	"first_level_id" bigint,
	"second_level_id" bigint,
	"third_level_id" bigint,
	"fourth_level_id" bigint,
	"operation_start_date" date,
	"location" text,
	"address" text,
	"post_code" text,
	"union_id" bigint,
	"email" text,
	"phone" text,
	"investor_id" bigint,
	"is_head_office" boolean DEFAULT false NOT NULL,
	"is_project_office" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "organizations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"app_title" text,
	"address" text,
	"phone" text,
	"email" text,
	"logo_file_id" bigint,
	"currency" text DEFAULT 'BDT' NOT NULL,
	"fiscal_year_start_month" integer DEFAULT 7 NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "organizations_code_unique" UNIQUE("code")
);
--> statement-breakpoint
CREATE TABLE "settings" (
	"org_id" bigint NOT NULL,
	"key" text NOT NULL,
	"value" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "settings_org_id_key_pk" PRIMARY KEY("org_id","key")
);
--> statement-breakpoint
CREATE TABLE "approval_ceilings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "approval_ceilings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"role_id" bigint NOT NULL,
	"product_id" bigint,
	"max_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "designations" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "designations_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "holidays" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "holidays_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint,
	"holiday_type" text NOT NULL,
	"holiday_date" date NOT NULL,
	"description" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "holidays_uq" UNIQUE NULLS NOT DISTINCT("org_id","office_id","holiday_date")
);
--> statement-breakpoint
CREATE TABLE "investors" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "investors_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "office_account_map" (
	"office_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "office_account_map_office_id_account_id_pk" PRIMARY KEY("office_id","account_id")
);
--> statement-breakpoint
CREATE TABLE "product_account_map" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "product_account_map_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"product_id" bigint,
	"event" text NOT NULL,
	"debit_account_id" bigint NOT NULL,
	"credit_account_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "product_account_map_uq" UNIQUE NULLS NOT DISTINCT("org_id","product_id","event")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "products_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"full_name" text,
	"short_name" text,
	"name_bn" text,
	"product_type" text DEFAULT 'loan' NOT NULL,
	"sc_rate" numeric(9, 4) DEFAULT '0' NOT NULL,
	"duration" integer DEFAULT 0 NOT NULL,
	"main_product_code" text,
	"main_item_name" text,
	"loan_installment_factor" numeric(12, 6) DEFAULT '0' NOT NULL,
	"sc_installment_factor" numeric(12, 6) DEFAULT '0' NOT NULL,
	"savings_installment" numeric(18, 2) DEFAULT '0' NOT NULL,
	"min_limit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"max_limit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_calc_method" text DEFAULT 'F' NOT NULL,
	"payment_frequency" text DEFAULT 'W' NOT NULL,
	"insurance_item_code" text,
	"insurance_item_rate" numeric(9, 4) DEFAULT '0' NOT NULL,
	"grace_period" integer DEFAULT 0 NOT NULL,
	"sub_main_category" text,
	"late_fee_percentage" numeric(9, 4) DEFAULT '0' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "purposes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "purposes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"main_sector" text,
	"main_sector_name" text,
	"sub_sector" text,
	"sub_sector_name" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "centers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "centers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"center_type" text DEFAULT 'samity' NOT NULL,
	"samity_type" text,
	"collection_type" text,
	"location_id" bigint,
	"employee_id" bigint,
	"collection_day" integer,
	"collection_date" date,
	"opening_date" date,
	"center_time" time,
	"status" text DEFAULT 'active' NOT NULL,
	"category_id" bigint,
	"country_id" bigint,
	"division_id" bigint,
	"district_id" bigint,
	"upazila_id" bigint,
	"union_id" bigint,
	"village_id" bigint,
	"zip_code" text,
	"address" text,
	"center_chief" text,
	"asso_center_chief" text,
	"panel_member" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "employee_history" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "employee_history_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"employee_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"joining_date" date NOT NULL,
	"release_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "employee_office_map" (
	"employee_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "employee_office_map_employee_id_office_id_pk" PRIMARY KEY("employee_id","office_id")
);
--> statement-breakpoint
CREATE TABLE "employees" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "employees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"name_bn" text,
	"designation_id" bigint,
	"guardian_name" text,
	"address" text,
	"phone" text,
	"email" text,
	"gender" text,
	"birth_date" date,
	"joining_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"release_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "expire_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "expire_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"death_type" text NOT NULL,
	"product_id" bigint,
	"relation" text,
	"expiry_name" text,
	"expire_date" date NOT NULL,
	"cause_of_death" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "groups" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "groups_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"code" text NOT NULL,
	"formation_date" date,
	"status" text DEFAULT 'active' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "member_asset_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_asset_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"cow" integer DEFAULT 0 NOT NULL,
	"goat" integer DEFAULT 0 NOT NULL,
	"sheep" integer DEFAULT 0 NOT NULL,
	"duck" integer DEFAULT 0 NOT NULL,
	"hen" integer DEFAULT 0 NOT NULL,
	"other_livestock" integer DEFAULT 0 NOT NULL,
	"bed" integer DEFAULT 0 NOT NULL,
	"chair" integer DEFAULT 0 NOT NULL,
	"table_count" integer DEFAULT 0 NOT NULL,
	"cycle" integer DEFAULT 0 NOT NULL,
	"radio" integer DEFAULT 0 NOT NULL,
	"ornament" integer DEFAULT 0 NOT NULL,
	"other_asset" integer DEFAULT 0 NOT NULL,
	"agri_land_decimal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"pond_land_decimal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"fallow_land_decimal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "member_asset_infos_member_id_unique" UNIQUE("member_id")
);
--> statement-breakpoint
CREATE TABLE "member_categories" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_categories_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"short_name" text,
	"name_bn" text,
	"savings_product_code" text,
	"admission_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"loan_form_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"passbook_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "member_family_members" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_family_members_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"name" text NOT NULL,
	"age" integer,
	"gender" text,
	"relation" text,
	"occupation" text,
	"second_occupation" text,
	"can_write_letter" boolean DEFAULT false NOT NULL,
	"can_write_address" boolean DEFAULT false NOT NULL,
	"finished_class_five" boolean DEFAULT false NOT NULL,
	"dropped_before_five" boolean DEFAULT false NOT NULL,
	"studying" boolean DEFAULT false NOT NULL,
	"can_sign" boolean DEFAULT false NOT NULL,
	"national_id" text,
	"mobile" text,
	"marital_status" text,
	"disabled" boolean DEFAULT false NOT NULL,
	"social_security" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "member_house_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_house_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"wall_materials" text[] DEFAULT '{}' NOT NULL,
	"roof_materials" text[] DEFAULT '{}' NOT NULL,
	"ownership" text,
	"homestead_decimal" numeric(12, 2) DEFAULT '0' NOT NULL,
	"house_count" integer DEFAULT 0 NOT NULL,
	"main_house_rooms" integer DEFAULT 0 NOT NULL,
	"other_houses" text,
	"roof_note" text,
	"wall_note" text,
	"floor_note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "member_house_infos_member_id_unique" UNIQUE("member_id")
);
--> statement-breakpoint
CREATE TABLE "member_land_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_land_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"land_types" text[] DEFAULT '{}' NOT NULL,
	"borga_condition" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "member_land_infos_member_id_unique" UNIQUE("member_id")
);
--> statement-breakpoint
CREATE TABLE "member_legacy_details" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_legacy_details_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"panel" text NOT NULL,
	"data" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "member_other_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_other_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"member_id" bigint NOT NULL,
	"water_source" text,
	"has_latrine" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "member_other_infos_member_id_unique" UNIQUE("member_id")
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "members_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"group_id" bigint,
	"category_id" bigint NOT NULL,
	"code" text NOT NULL,
	"old_code" text,
	"name" text NOT NULL,
	"name_bn" text,
	"father_name" text,
	"father_name_bn" text,
	"mother_name" text,
	"mother_name_bn" text,
	"spouse_name" text,
	"marital_status" text,
	"pre_country_id" bigint,
	"pre_division_id" bigint,
	"pre_district_id" bigint,
	"pre_upazila_id" bigint,
	"pre_union_id" bigint,
	"pre_village_id" bigint,
	"pre_zip_code" text,
	"pre_address" text,
	"same_as_present" boolean DEFAULT false NOT NULL,
	"per_country_id" bigint,
	"per_division_id" bigint,
	"per_district_id" bigint,
	"per_upazila_id" bigint,
	"per_union_id" bigint,
	"per_village_id" bigint,
	"per_zip_code" text,
	"per_address" text,
	"national_id" text,
	"smart_card_no" text,
	"ident_type_id" text,
	"other_id_no" text,
	"birth_date" date,
	"place_of_birth_id" bigint,
	"citizenship" text,
	"gender" text,
	"joining_date" date NOT NULL,
	"home_type" text,
	"education" text,
	"family_member_count" integer DEFAULT 0 NOT NULL,
	"email" text,
	"phone" text,
	"family_contact_no" text,
	"reference_name" text,
	"co_applicant_name" text,
	"occupation" text,
	"total_wealth" numeric(18, 2) DEFAULT '0' NOT NULL,
	"member_type" text,
	"tin" text,
	"tax_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"uses_mfs" text,
	"transaction_medium" text,
	"photo_file_id" bigint,
	"thumb_file_id" bigint,
	"signature_file_id" bigint,
	"status" text DEFAULT 'pending' NOT NULL,
	"approval_date" date,
	"approved_at" timestamp with time zone,
	"approved_by" bigint,
	"admission_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"passbook_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"loan_form_fee" numeric(18, 2) DEFAULT '0' NOT NULL,
	"release_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "passbook_registers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "passbook_registers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"stock_id" bigint NOT NULL,
	"passbook_no" integer NOT NULL,
	"issue_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "passbook_stocks" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "passbook_stocks_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"lot_no" text NOT NULL,
	"qty" integer DEFAULT 0 NOT NULL,
	"starting_no" integer DEFAULT 0 NOT NULL,
	"last_issue_no" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "working_area_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "working_area_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"program_id" bigint,
	"working_area" text,
	"no_of_upazila" integer DEFAULT 0 NOT NULL,
	"no_of_municipality" integer DEFAULT 0 NOT NULL,
	"no_of_village" integer DEFAULT 0 NOT NULL,
	"self_employment_male" integer DEFAULT 0 NOT NULL,
	"self_employment_female" integer DEFAULT 0 NOT NULL,
	"paid_employment_male" integer DEFAULT 0 NOT NULL,
	"paid_employment_female" integer DEFAULT 0 NOT NULL,
	"paid_employment_outside_male" integer DEFAULT 0 NOT NULL,
	"paid_employment_outside_female" integer DEFAULT 0 NOT NULL,
	"entry_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "account_closes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "account_closes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"savings_account_id" bigint NOT NULL,
	"transaction_date" date NOT NULL,
	"balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "account_closes_savings_account_id_unique" UNIQUE("savings_account_id")
);
--> statement-breakpoint
CREATE TABLE "business_days" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "business_days_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"business_date" date NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_by" bigint,
	"ended_at" timestamp with time zone,
	"ended_by" bigint,
	"auto_vouchers_at" timestamp with time zone,
	"ledger_posted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "category_transfers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "category_transfers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"from_category_id" bigint NOT NULL,
	"to_category_id" bigint NOT NULL,
	"from_product_id" bigint,
	"to_product_id" bigint,
	"saving_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"transfer_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "disbursement_transfers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "disbursement_transfers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"loan_id" bigint NOT NULL,
	"new_loan_id" bigint NOT NULL,
	"from_product_id" bigint NOT NULL,
	"to_product_id" bigint NOT NULL,
	"transfer_date" date NOT NULL,
	"principal_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "loan_schedules" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "loan_schedules_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"loan_id" bigint NOT NULL,
	"installment_no" integer NOT NULL,
	"due_date" date NOT NULL,
	"principal_due" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_due" numeric(18, 2) DEFAULT '0' NOT NULL,
	"principal_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"paid_date" date
);
--> statement-breakpoint
CREATE TABLE "loan_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "loan_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"loan_id" bigint NOT NULL,
	"business_date" date NOT NULL,
	"kind" text NOT NULL,
	"principal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"service_charge" numeric(18, 2) DEFAULT '0' NOT NULL,
	"fine" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"installment_no" integer,
	"trans_type" text DEFAULT 'cash' NOT NULL,
	"bank_account_id" bigint,
	"cheque_no" text,
	"source" text DEFAULT 'member' NOT NULL,
	"employee_id" bigint,
	"is_posted" boolean DEFAULT false NOT NULL,
	"voucher_id" bigint,
	"reverses_id" bigint,
	"remarks" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "loans" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "loans_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"investor_id" bigint,
	"purpose_id" bigint,
	"employee_id" bigint,
	"loan_no" text NOT NULL,
	"loan_term" integer DEFAULT 1 NOT NULL,
	"frequency_mode" text DEFAULT 'W' NOT NULL,
	"disbursement_type" text DEFAULT 'full' NOT NULL,
	"applied_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"approved_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"principal_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_rate" numeric(9, 4) DEFAULT '0' NOT NULL,
	"duration" integer DEFAULT 0 NOT NULL,
	"loan_installment" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_installment" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"insurance_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"co_applicant_name" text,
	"passbook_register_id" bigint,
	"trans_type" text DEFAULT 'cash' NOT NULL,
	"bank_account_id" bigint,
	"bank_name" text,
	"bank_branch" text,
	"cheque_no" text,
	"cheque_issue_date" date,
	"emp_self_full_male" integer DEFAULT 0 NOT NULL,
	"emp_self_full_female" integer DEFAULT 0 NOT NULL,
	"emp_self_part_male" integer DEFAULT 0 NOT NULL,
	"emp_self_part_female" integer DEFAULT 0 NOT NULL,
	"emp_wage_full_male" integer DEFAULT 0 NOT NULL,
	"emp_wage_full_female" integer DEFAULT 0 NOT NULL,
	"emp_wage_part_male" integer DEFAULT 0 NOT NULL,
	"emp_wage_part_female" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'proposed' NOT NULL,
	"proposal_date" date NOT NULL,
	"approve_date" date,
	"approved_by" bigint,
	"disburse_date" date,
	"installment_start_date" date,
	"expiry_date" date,
	"principal_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"sc_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"fine_paid" numeric(18, 2) DEFAULT '0' NOT NULL,
	"rebate_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"installments_paid" integer DEFAULT 0 NOT NULL,
	"last_trx_date" date,
	"paid_off_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "member_transfers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "member_transfers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"from_office_id" bigint NOT NULL,
	"from_center_id" bigint NOT NULL,
	"from_group_id" bigint,
	"to_office_id" bigint NOT NULL,
	"to_center_id" bigint NOT NULL,
	"to_group_id" bigint,
	"transfer_date" date NOT NULL,
	"old_member_code" text,
	"new_member_code" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "miscellaneous_entries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "miscellaneous_entries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"product_id" bigint,
	"entry_date" date NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"remarks" text,
	"is_posted" boolean DEFAULT false NOT NULL,
	"voucher_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "period_closings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "period_closings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"kind" text NOT NULL,
	"period_end" date NOT NULL,
	"closed_at" timestamp with time zone DEFAULT now() NOT NULL,
	"closed_by" bigint
);
--> statement-breakpoint
CREATE TABLE "savings_accounts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "savings_accounts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"product_id" bigint NOT NULL,
	"account_no" integer NOT NULL,
	"opening_date" date NOT NULL,
	"savings_installment" numeric(18, 2) DEFAULT '0' NOT NULL,
	"interest_rate" numeric(9, 4) DEFAULT '0' NOT NULL,
	"matured_date" date,
	"ref_employee_id" bigint,
	"status" text DEFAULT 'active' NOT NULL,
	"closed_date" date,
	"deposit_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"withdrawal_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"interest_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"monthly_interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"penalty_total" numeric(18, 2) DEFAULT '0' NOT NULL,
	"balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"last_trx_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "savings_interest_calcs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "savings_interest_calcs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"savings_account_id" bigint NOT NULL,
	"period_start" date NOT NULL,
	"period_end" date NOT NULL,
	"balance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"interest_rate" numeric(9, 4) DEFAULT '0' NOT NULL,
	"interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"is_added" boolean DEFAULT false NOT NULL,
	"added_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "savings_nominees" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "savings_nominees_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"savings_account_id" bigint NOT NULL,
	"name" text NOT NULL,
	"father_name" text,
	"relation" text,
	"address" text,
	"allocation" numeric(9, 4) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "savings_transactions" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "savings_transactions_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"savings_account_id" bigint NOT NULL,
	"business_date" date NOT NULL,
	"kind" text NOT NULL,
	"deposit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"withdrawal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"penalty" numeric(18, 2) DEFAULT '0' NOT NULL,
	"balance_after" numeric(18, 2) DEFAULT '0' NOT NULL,
	"trans_type" text DEFAULT 'cash' NOT NULL,
	"bank_account_id" bigint,
	"cheque_no" text,
	"source" text DEFAULT 'member' NOT NULL,
	"employee_id" bigint,
	"is_posted" boolean DEFAULT false NOT NULL,
	"voucher_id" bigint,
	"reverses_id" bigint,
	"remarks" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "write_offs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "write_offs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint NOT NULL,
	"member_id" bigint NOT NULL,
	"loan_id" bigint NOT NULL,
	"declare_date" date NOT NULL,
	"write_off_principal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"write_off_interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"stage" text DEFAULT 'declared' NOT NULL,
	"final_date" date,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "write_offs_loan_id_unique" UNIQUE("loan_id")
);
--> statement-breakpoint
CREATE TABLE "acc_charts" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "acc_charts_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"code" text NOT NULL,
	"name" text NOT NULL,
	"level" integer NOT NULL,
	"parent_id" bigint,
	"first_id" bigint,
	"second_id" bigint,
	"third_id" bigint,
	"fourth_id" bigint,
	"fifth_id" bigint,
	"is_transaction" boolean DEFAULT true NOT NULL,
	"nature" text,
	"module" text DEFAULT 'accounting' NOT NULL,
	"office_level" text DEFAULT 'branch' NOT NULL,
	"category" text,
	"note_id" bigint,
	"is_cash" boolean DEFAULT false NOT NULL,
	"is_bank" boolean DEFAULT false NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "acc_ledger_balances" (
	"office_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"business_date" date NOT NULL,
	"debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	CONSTRAINT "acc_ledger_balances_office_id_account_id_business_date_pk" PRIMARY KEY("office_id","account_id","business_date")
);
--> statement-breakpoint
CREATE TABLE "acc_notes" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "acc_notes_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"note_no" text NOT NULL,
	"name" text NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "batch_postings" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "batch_postings_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"batch_file_date" date NOT NULL,
	"batch_file_no" text NOT NULL,
	"tr_date" date NOT NULL,
	"office_id" bigint NOT NULL,
	"unit_name" text,
	"account_id" bigint NOT NULL,
	"voucher_type" text,
	"narration" text,
	"credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"is_posted" boolean DEFAULT false NOT NULL,
	"voucher_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "budget_particulars" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "budget_particulars_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "budgets" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "budgets_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"budget_type" text DEFAULT 'financial' NOT NULL,
	"budget_year" integer NOT NULL,
	"budget_date" date,
	"account_id" bigint NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "target_achievements" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "target_achievements_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"particular_id" bigint NOT NULL,
	"target_current_year" numeric(18, 2) DEFAULT '0' NOT NULL,
	"target" numeric(18, 2) DEFAULT '0' NOT NULL,
	"target_date" date,
	"product_id" bigint,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "voucher_lines" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "voucher_lines_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"voucher_id" bigint NOT NULL,
	"line_no" integer NOT NULL,
	"account_id" bigint NOT NULL,
	"debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"narration" text
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "vouchers_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"voucher_no" text NOT NULL,
	"seq" integer NOT NULL,
	"fiscal_year" integer NOT NULL,
	"trx_date" date NOT NULL,
	"voucher_type" text DEFAULT 'CA' NOT NULL,
	"side" text DEFAULT 'journal' NOT NULL,
	"description" text,
	"reference" text,
	"bank_account_id" bigint,
	"recon_purpose_code" text,
	"is_auto" boolean DEFAULT false NOT NULL,
	"source_module" text,
	"source_ref" text,
	"is_posted" boolean DEFAULT false NOT NULL,
	"posted_at" timestamp with time zone,
	"reconcile_status" text DEFAULT 'none' NOT NULL,
	"reconcile_office_id" bigint,
	"total_debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"total_credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "cum_ais" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cum_ais_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"account_id" bigint NOT NULL,
	"recon_purpose_code" text,
	"voucher_type" text DEFAULT 'debit' NOT NULL,
	"voucher_no" text,
	"reference" text,
	"debit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"credit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"narration" text,
	"ais_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "cum_mis" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "cum_mis_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"center_id" bigint,
	"product_id" bigint,
	"report_item" text,
	"investor_id" bigint,
	"gender" text,
	"no_of_loanee" integer DEFAULT 0 NOT NULL,
	"no_of_loan" integer DEFAULT 0 NOT NULL,
	"upto_disbursement" numeric(18, 2) DEFAULT '0' NOT NULL,
	"upto_recovery" numeric(18, 2) DEFAULT '0' NOT NULL,
	"upto_admission" integer DEFAULT 0 NOT NULL,
	"upto_dropout" integer DEFAULT 0 NOT NULL,
	"upto_fully_repaid" integer DEFAULT 0 NOT NULL,
	"upto_deposit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"upto_interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"upto_withdrawal" numeric(18, 2) DEFAULT '0' NOT NULL,
	"write_off_loan" numeric(18, 2) DEFAULT '0' NOT NULL,
	"write_off_interest" numeric(18, 2) DEFAULT '0' NOT NULL,
	"mis_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "mra_mfi_infos" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mra_mfi_infos_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"mfi_name" text NOT NULL,
	"license_no" text,
	"ho_address" text,
	"ho_email" text,
	"ho_web_address" text,
	"ho_phone" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "mra_remittance_activities" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mra_remittance_activities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"no_of_client" integer DEFAULT 0 NOT NULL,
	"remitted_amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"commission" numeric(18, 2) DEFAULT '0' NOT NULL,
	"linked_bank" text,
	"remark" text,
	"transaction_date" date NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "mra_training_summaries" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mra_training_summaries_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"training_type" text,
	"training_date" date NOT NULL,
	"participants" integer DEFAULT 0 NOT NULL,
	"course_name" text,
	"cost_general_fund" numeric(18, 2) DEFAULT '0' NOT NULL,
	"cost_micro_finance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"cost_donation" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_cost_source1" text,
	"cost_amount1" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_cost_source2" text,
	"cost_amount2" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_cost_source3" text,
	"cost_amount3" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "mra_welfare_activities" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "mra_welfare_activities_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"activity_date" date NOT NULL,
	"activity_name" text,
	"surplus_microfinance" numeric(18, 2) DEFAULT '0' NOT NULL,
	"surplus_other" numeric(18, 2) DEFAULT '0' NOT NULL,
	"own_fund" numeric(18, 2) DEFAULT '0' NOT NULL,
	"donation" numeric(18, 2) DEFAULT '0' NOT NULL,
	"other_source" numeric(18, 2) DEFAULT '0' NOT NULL,
	"covering_area" text,
	"beneficiaries" integer DEFAULT 0 NOT NULL,
	"duration" text,
	"expenditure" numeric(18, 2) DEFAULT '0' NOT NULL,
	"surplus_deficit" numeric(18, 2) DEFAULT '0' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "audit_trail" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "audit_trail_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint,
	"user_id" bigint,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	"ip" text,
	"page" text,
	"action" text NOT NULL,
	"request_type" text,
	"url" text,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "correction_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "correction_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"user_id" bigint,
	"kind" text NOT NULL,
	"business_date" date,
	"ref_table" text,
	"ref_id" bigint,
	"before" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"after" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "org_pages" (
	"org_id" bigint NOT NULL,
	"page_id" bigint NOT NULL,
	CONSTRAINT "org_pages_org_id_page_id_pk" PRIMARY KEY("org_id","page_id")
);
--> statement-breakpoint
CREATE TABLE "pages" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "pages_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"key" text NOT NULL,
	"menu" text NOT NULL,
	"parent_key" text,
	"name" text NOT NULL,
	"depth" integer NOT NULL,
	"route" text,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"in_sidebar" boolean DEFAULT true NOT NULL,
	"report_slug" text,
	CONSTRAINT "pages_key_unique" UNIQUE("key")
);
--> statement-breakpoint
CREATE TABLE "payment_logs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "payment_logs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint,
	"center_id" bigint,
	"loan_id" bigint,
	"paid_at" timestamp with time zone DEFAULT now() NOT NULL,
	"currency" text DEFAULT 'BDT' NOT NULL,
	"amount" numeric(18, 2) DEFAULT '0' NOT NULL,
	"withheld" numeric(18, 2) DEFAULT '0' NOT NULL,
	"payment_identity" text
);
--> statement-breakpoint
CREATE TABLE "process_runs" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "process_runs_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint NOT NULL,
	"slug" text NOT NULL,
	"business_date" date,
	"params" jsonb,
	"status" text DEFAULT 'running' NOT NULL,
	"message" text,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	"run_by" bigint
);
--> statement-breakpoint
CREATE TABLE "refresh_tokens" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "refresh_tokens_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"user_id" bigint NOT NULL,
	"office_id" bigint,
	"token_hash" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"ip" text,
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "refresh_tokens_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "role_permissions" (
	"role_id" bigint NOT NULL,
	"page_id" bigint NOT NULL,
	"level" text DEFAULT 'readonly' NOT NULL,
	CONSTRAINT "role_permissions_role_id_page_id_pk" PRIMARY KEY("role_id","page_id")
);
--> statement-breakpoint
CREATE TABLE "roles" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "roles_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"name" text NOT NULL,
	"is_system" boolean DEFAULT false NOT NULL,
	"is_super_admin" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "sms_config" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sms_config_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"provider" text DEFAULT 'twilio' NOT NULL,
	"account_sid" text,
	"auth_token_enc" text,
	"phone_no" text,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint,
	CONSTRAINT "sms_config_org_id_unique" UNIQUE("org_id")
);
--> statement-breakpoint
CREATE TABLE "sms_queue" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "sms_queue_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"office_id" bigint,
	"member_id" bigint,
	"mobile_no" text NOT NULL,
	"message" text NOT NULL,
	"sms_type" text DEFAULT 'general' NOT NULL,
	"status" text DEFAULT 'not_sent' NOT NULL,
	"message_length" integer DEFAULT 0 NOT NULL,
	"sms_count" integer DEFAULT 0 NOT NULL,
	"queued_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" bigint PRIMARY KEY GENERATED ALWAYS AS IDENTITY (sequence name "users_id_seq" INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 START WITH 1 CACHE 1),
	"org_id" bigint NOT NULL,
	"username" text NOT NULL,
	"full_name" text NOT NULL,
	"email" text,
	"password_hash" text NOT NULL,
	"role_id" bigint NOT NULL,
	"employee_id" bigint,
	"is_active" boolean DEFAULT true NOT NULL,
	"last_login_at" timestamp with time zone,
	"failed_login_count" integer DEFAULT 0 NOT NULL,
	"locked_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" bigint,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" bigint
);
--> statement-breakpoint
ALTER TABLE "counters" ADD CONSTRAINT "counters_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "files" ADD CONSTRAINT "files_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_districts" ADD CONSTRAINT "geo_districts_division_id_geo_divisions_id_fk" FOREIGN KEY ("division_id") REFERENCES "public"."geo_divisions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_divisions" ADD CONSTRAINT "geo_divisions_country_id_geo_countries_id_fk" FOREIGN KEY ("country_id") REFERENCES "public"."geo_countries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_unions" ADD CONSTRAINT "geo_unions_upazila_id_geo_upazilas_id_fk" FOREIGN KEY ("upazila_id") REFERENCES "public"."geo_upazilas"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_upazilas" ADD CONSTRAINT "geo_upazilas_district_id_geo_districts_id_fk" FOREIGN KEY ("district_id") REFERENCES "public"."geo_districts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "geo_villages" ADD CONSTRAINT "geo_villages_union_id_geo_unions_id_fk" FOREIGN KEY ("union_id") REFERENCES "public"."geo_unions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lookups" ADD CONSTRAINT "lookups_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "offices" ADD CONSTRAINT "offices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "settings" ADD CONSTRAINT "settings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_ceilings" ADD CONSTRAINT "approval_ceilings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_ceilings" ADD CONSTRAINT "approval_ceilings_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approval_ceilings" ADD CONSTRAINT "approval_ceilings_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "designations" ADD CONSTRAINT "designations_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "holidays" ADD CONSTRAINT "holidays_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "investors" ADD CONSTRAINT "investors_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_account_map" ADD CONSTRAINT "office_account_map_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "office_account_map" ADD CONSTRAINT "office_account_map_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_account_map" ADD CONSTRAINT "product_account_map_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_account_map" ADD CONSTRAINT "product_account_map_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_account_map" ADD CONSTRAINT "product_account_map_debit_account_id_acc_charts_id_fk" FOREIGN KEY ("debit_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_account_map" ADD CONSTRAINT "product_account_map_credit_account_id_acc_charts_id_fk" FOREIGN KEY ("credit_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "purposes" ADD CONSTRAINT "purposes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "centers" ADD CONSTRAINT "centers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "centers" ADD CONSTRAINT "centers_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "centers" ADD CONSTRAINT "centers_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "centers" ADD CONSTRAINT "centers_category_id_member_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."member_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_history" ADD CONSTRAINT "employee_history_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_history" ADD CONSTRAINT "employee_history_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_history" ADD CONSTRAINT "employee_history_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_office_map" ADD CONSTRAINT "employee_office_map_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employee_office_map" ADD CONSTRAINT "employee_office_map_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "employees" ADD CONSTRAINT "employees_designation_id_designations_id_fk" FOREIGN KEY ("designation_id") REFERENCES "public"."designations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expire_infos" ADD CONSTRAINT "expire_infos_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expire_infos" ADD CONSTRAINT "expire_infos_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expire_infos" ADD CONSTRAINT "expire_infos_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expire_infos" ADD CONSTRAINT "expire_infos_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "expire_infos" ADD CONSTRAINT "expire_infos_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "groups" ADD CONSTRAINT "groups_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_asset_infos" ADD CONSTRAINT "member_asset_infos_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_categories" ADD CONSTRAINT "member_categories_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_family_members" ADD CONSTRAINT "member_family_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_house_infos" ADD CONSTRAINT "member_house_infos_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_land_infos" ADD CONSTRAINT "member_land_infos_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_legacy_details" ADD CONSTRAINT "member_legacy_details_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_other_infos" ADD CONSTRAINT "member_other_infos_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_group_id_groups_id_fk" FOREIGN KEY ("group_id") REFERENCES "public"."groups"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_category_id_member_categories_id_fk" FOREIGN KEY ("category_id") REFERENCES "public"."member_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_photo_file_id_files_id_fk" FOREIGN KEY ("photo_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_thumb_file_id_files_id_fk" FOREIGN KEY ("thumb_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_signature_file_id_files_id_fk" FOREIGN KEY ("signature_file_id") REFERENCES "public"."files"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_registers" ADD CONSTRAINT "passbook_registers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_registers" ADD CONSTRAINT "passbook_registers_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_registers" ADD CONSTRAINT "passbook_registers_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_registers" ADD CONSTRAINT "passbook_registers_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_registers" ADD CONSTRAINT "passbook_registers_stock_id_passbook_stocks_id_fk" FOREIGN KEY ("stock_id") REFERENCES "public"."passbook_stocks"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_stocks" ADD CONSTRAINT "passbook_stocks_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "passbook_stocks" ADD CONSTRAINT "passbook_stocks_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "working_area_logs" ADD CONSTRAINT "working_area_logs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "working_area_logs" ADD CONSTRAINT "working_area_logs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "working_area_logs" ADD CONSTRAINT "working_area_logs_program_id_member_categories_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."member_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_closes" ADD CONSTRAINT "account_closes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_closes" ADD CONSTRAINT "account_closes_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_closes" ADD CONSTRAINT "account_closes_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_closes" ADD CONSTRAINT "account_closes_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "account_closes" ADD CONSTRAINT "account_closes_savings_account_id_savings_accounts_id_fk" FOREIGN KEY ("savings_account_id") REFERENCES "public"."savings_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_days" ADD CONSTRAINT "business_days_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "business_days" ADD CONSTRAINT "business_days_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_from_category_id_member_categories_id_fk" FOREIGN KEY ("from_category_id") REFERENCES "public"."member_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_to_category_id_member_categories_id_fk" FOREIGN KEY ("to_category_id") REFERENCES "public"."member_categories"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_from_product_id_products_id_fk" FOREIGN KEY ("from_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "category_transfers" ADD CONSTRAINT "category_transfers_to_product_id_products_id_fk" FOREIGN KEY ("to_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_new_loan_id_loans_id_fk" FOREIGN KEY ("new_loan_id") REFERENCES "public"."loans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_from_product_id_products_id_fk" FOREIGN KEY ("from_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "disbursement_transfers" ADD CONSTRAINT "disbursement_transfers_to_product_id_products_id_fk" FOREIGN KEY ("to_product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_schedules" ADD CONSTRAINT "loan_schedules_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_bank_account_id_acc_charts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loan_transactions" ADD CONSTRAINT "loan_transactions_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_purpose_id_purposes_id_fk" FOREIGN KEY ("purpose_id") REFERENCES "public"."purposes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_passbook_register_id_passbook_registers_id_fk" FOREIGN KEY ("passbook_register_id") REFERENCES "public"."passbook_registers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "loans" ADD CONSTRAINT "loans_bank_account_id_acc_charts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_from_office_id_offices_id_fk" FOREIGN KEY ("from_office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_from_center_id_centers_id_fk" FOREIGN KEY ("from_center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_to_office_id_offices_id_fk" FOREIGN KEY ("to_office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "member_transfers" ADD CONSTRAINT "member_transfers_to_center_id_centers_id_fk" FOREIGN KEY ("to_center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "miscellaneous_entries" ADD CONSTRAINT "miscellaneous_entries_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "period_closings" ADD CONSTRAINT "period_closings_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_accounts" ADD CONSTRAINT "savings_accounts_ref_employee_id_employees_id_fk" FOREIGN KEY ("ref_employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_interest_calcs" ADD CONSTRAINT "savings_interest_calcs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_interest_calcs" ADD CONSTRAINT "savings_interest_calcs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_interest_calcs" ADD CONSTRAINT "savings_interest_calcs_savings_account_id_savings_accounts_id_fk" FOREIGN KEY ("savings_account_id") REFERENCES "public"."savings_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_nominees" ADD CONSTRAINT "savings_nominees_savings_account_id_savings_accounts_id_fk" FOREIGN KEY ("savings_account_id") REFERENCES "public"."savings_accounts"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_savings_account_id_savings_accounts_id_fk" FOREIGN KEY ("savings_account_id") REFERENCES "public"."savings_accounts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_bank_account_id_acc_charts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "savings_transactions" ADD CONSTRAINT "savings_transactions_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "write_offs" ADD CONSTRAINT "write_offs_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_charts" ADD CONSTRAINT "acc_charts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_charts" ADD CONSTRAINT "acc_charts_note_id_acc_notes_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."acc_notes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_ledger_balances" ADD CONSTRAINT "acc_ledger_balances_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_ledger_balances" ADD CONSTRAINT "acc_ledger_balances_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "acc_notes" ADD CONSTRAINT "acc_notes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_postings" ADD CONSTRAINT "batch_postings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_postings" ADD CONSTRAINT "batch_postings_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_postings" ADD CONSTRAINT "batch_postings_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "batch_postings" ADD CONSTRAINT "batch_postings_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budget_particulars" ADD CONSTRAINT "budget_particulars_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "budgets" ADD CONSTRAINT "budgets_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_achievements" ADD CONSTRAINT "target_achievements_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_achievements" ADD CONSTRAINT "target_achievements_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_achievements" ADD CONSTRAINT "target_achievements_particular_id_budget_particulars_id_fk" FOREIGN KEY ("particular_id") REFERENCES "public"."budget_particulars"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "target_achievements" ADD CONSTRAINT "target_achievements_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_voucher_id_vouchers_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."vouchers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_lines" ADD CONSTRAINT "voucher_lines_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_bank_account_id_acc_charts_id_fk" FOREIGN KEY ("bank_account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vouchers" ADD CONSTRAINT "vouchers_reconcile_office_id_offices_id_fk" FOREIGN KEY ("reconcile_office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_ais" ADD CONSTRAINT "cum_ais_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_ais" ADD CONSTRAINT "cum_ais_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_ais" ADD CONSTRAINT "cum_ais_account_id_acc_charts_id_fk" FOREIGN KEY ("account_id") REFERENCES "public"."acc_charts"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_mis" ADD CONSTRAINT "cum_mis_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_mis" ADD CONSTRAINT "cum_mis_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_mis" ADD CONSTRAINT "cum_mis_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_mis" ADD CONSTRAINT "cum_mis_product_id_products_id_fk" FOREIGN KEY ("product_id") REFERENCES "public"."products"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "cum_mis" ADD CONSTRAINT "cum_mis_investor_id_investors_id_fk" FOREIGN KEY ("investor_id") REFERENCES "public"."investors"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_mfi_infos" ADD CONSTRAINT "mra_mfi_infos_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_remittance_activities" ADD CONSTRAINT "mra_remittance_activities_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_remittance_activities" ADD CONSTRAINT "mra_remittance_activities_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_training_summaries" ADD CONSTRAINT "mra_training_summaries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_training_summaries" ADD CONSTRAINT "mra_training_summaries_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_welfare_activities" ADD CONSTRAINT "mra_welfare_activities_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mra_welfare_activities" ADD CONSTRAINT "mra_welfare_activities_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_trail" ADD CONSTRAINT "audit_trail_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_logs" ADD CONSTRAINT "correction_logs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "correction_logs" ADD CONSTRAINT "correction_logs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_pages" ADD CONSTRAINT "org_pages_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "org_pages" ADD CONSTRAINT "org_pages_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_logs" ADD CONSTRAINT "payment_logs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_logs" ADD CONSTRAINT "payment_logs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_logs" ADD CONSTRAINT "payment_logs_center_id_centers_id_fk" FOREIGN KEY ("center_id") REFERENCES "public"."centers"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payment_logs" ADD CONSTRAINT "payment_logs_loan_id_loans_id_fk" FOREIGN KEY ("loan_id") REFERENCES "public"."loans"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_runs" ADD CONSTRAINT "process_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "process_runs" ADD CONSTRAINT "process_runs_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "refresh_tokens" ADD CONSTRAINT "refresh_tokens_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_page_id_pages_id_fk" FOREIGN KEY ("page_id") REFERENCES "public"."pages"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "roles" ADD CONSTRAINT "roles_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_config" ADD CONSTRAINT "sms_config_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_queue" ADD CONSTRAINT "sms_queue_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_queue" ADD CONSTRAINT "sms_queue_office_id_offices_id_fk" FOREIGN KEY ("office_id") REFERENCES "public"."offices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sms_queue" ADD CONSTRAINT "sms_queue_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_role_id_roles_id_fk" FOREIGN KEY ("role_id") REFERENCES "public"."roles"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_employee_id_employees_id_fk" FOREIGN KEY ("employee_id") REFERENCES "public"."employees"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "geo_districts_parent_idx" ON "geo_districts" USING btree ("division_id");--> statement-breakpoint
CREATE INDEX "geo_divisions_parent_idx" ON "geo_divisions" USING btree ("country_id");--> statement-breakpoint
CREATE INDEX "geo_unions_parent_idx" ON "geo_unions" USING btree ("upazila_id");--> statement-breakpoint
CREATE INDEX "geo_upazilas_parent_idx" ON "geo_upazilas" USING btree ("district_id");--> statement-breakpoint
CREATE INDEX "geo_villages_parent_idx" ON "geo_villages" USING btree ("union_id");--> statement-breakpoint
CREATE INDEX "lookups_type_idx" ON "lookups" USING btree ("type");--> statement-breakpoint
CREATE UNIQUE INDEX "offices_org_code_uq" ON "offices" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "offices_parent_idx" ON "offices" USING btree ("parent_id");--> statement-breakpoint
CREATE UNIQUE INDEX "designations_org_code_uq" ON "designations" USING btree ("org_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "investors_org_code_uq" ON "investors" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "office_account_map_account_idx" ON "office_account_map" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_org_code_uq" ON "products" USING btree ("org_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "purposes_org_code_uq" ON "purposes" USING btree ("org_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "centers_office_code_uq" ON "centers" USING btree ("office_id","code");--> statement-breakpoint
CREATE INDEX "centers_employee_idx" ON "centers" USING btree ("employee_id");--> statement-breakpoint
CREATE INDEX "employee_history_employee_idx" ON "employee_history" USING btree ("employee_id");--> statement-breakpoint
CREATE UNIQUE INDEX "employees_org_code_uq" ON "employees" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "employees_office_idx" ON "employees" USING btree ("office_id");--> statement-breakpoint
CREATE INDEX "expire_infos_member_idx" ON "expire_infos" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "groups_office_code_uq" ON "groups" USING btree ("office_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "member_categories_org_code_uq" ON "member_categories" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "member_family_members_member_idx" ON "member_family_members" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "member_legacy_details_uq" ON "member_legacy_details" USING btree ("member_id","panel");--> statement-breakpoint
CREATE UNIQUE INDEX "members_org_code_uq" ON "members" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "members_center_idx" ON "members" USING btree ("center_id");--> statement-breakpoint
CREATE INDEX "members_office_status_idx" ON "members" USING btree ("office_id","status");--> statement-breakpoint
CREATE INDEX "members_national_id_idx" ON "members" USING btree ("national_id");--> statement-breakpoint
CREATE UNIQUE INDEX "passbook_registers_uq" ON "passbook_registers" USING btree ("stock_id","passbook_no");--> statement-breakpoint
CREATE INDEX "passbook_registers_member_idx" ON "passbook_registers" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "business_days_uq" ON "business_days" USING btree ("office_id","business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "loan_schedules_uq" ON "loan_schedules" USING btree ("loan_id","installment_no");--> statement-breakpoint
CREATE INDEX "loan_schedules_due_idx" ON "loan_schedules" USING btree ("due_date");--> statement-breakpoint
CREATE INDEX "loan_trx_office_date_idx" ON "loan_transactions" USING btree ("office_id","business_date");--> statement-breakpoint
CREATE INDEX "loan_trx_loan_idx" ON "loan_transactions" USING btree ("loan_id","business_date");--> statement-breakpoint
CREATE INDEX "loan_trx_member_idx" ON "loan_transactions" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "loans_org_no_uq" ON "loans" USING btree ("org_id","loan_no");--> statement-breakpoint
CREATE INDEX "loans_member_idx" ON "loans" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "loans_center_idx" ON "loans" USING btree ("center_id","status");--> statement-breakpoint
CREATE INDEX "loans_office_status_idx" ON "loans" USING btree ("office_id","status");--> statement-breakpoint
CREATE INDEX "member_transfers_member_idx" ON "member_transfers" USING btree ("member_id");--> statement-breakpoint
CREATE INDEX "misc_entries_office_date_idx" ON "miscellaneous_entries" USING btree ("office_id","entry_date");--> statement-breakpoint
CREATE UNIQUE INDEX "period_closings_uq" ON "period_closings" USING btree ("office_id","kind","period_end");--> statement-breakpoint
CREATE UNIQUE INDEX "savings_accounts_uq" ON "savings_accounts" USING btree ("member_id","product_id","account_no");--> statement-breakpoint
CREATE INDEX "savings_accounts_center_idx" ON "savings_accounts" USING btree ("center_id");--> statement-breakpoint
CREATE INDEX "savings_accounts_office_idx" ON "savings_accounts" USING btree ("office_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "savings_interest_calcs_uq" ON "savings_interest_calcs" USING btree ("savings_account_id","period_end");--> statement-breakpoint
CREATE INDEX "savings_interest_calcs_office_idx" ON "savings_interest_calcs" USING btree ("office_id","period_end");--> statement-breakpoint
CREATE INDEX "savings_nominees_account_idx" ON "savings_nominees" USING btree ("savings_account_id");--> statement-breakpoint
CREATE INDEX "savings_trx_office_date_idx" ON "savings_transactions" USING btree ("office_id","business_date");--> statement-breakpoint
CREATE INDEX "savings_trx_account_idx" ON "savings_transactions" USING btree ("savings_account_id","business_date");--> statement-breakpoint
CREATE INDEX "savings_trx_member_idx" ON "savings_transactions" USING btree ("member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_charts_org_code_uq" ON "acc_charts" USING btree ("org_id","code");--> statement-breakpoint
CREATE INDEX "acc_charts_parent_idx" ON "acc_charts" USING btree ("parent_id");--> statement-breakpoint
CREATE INDEX "acc_ledger_balances_date_idx" ON "acc_ledger_balances" USING btree ("business_date");--> statement-breakpoint
CREATE UNIQUE INDEX "acc_notes_uq" ON "acc_notes" USING btree ("org_id","note_no");--> statement-breakpoint
CREATE INDEX "batch_postings_file_idx" ON "batch_postings" USING btree ("org_id","batch_file_date","batch_file_no");--> statement-breakpoint
CREATE INDEX "voucher_lines_voucher_idx" ON "voucher_lines" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "voucher_lines_account_idx" ON "voucher_lines" USING btree ("account_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vouchers_office_no_uq" ON "vouchers" USING btree ("office_id","voucher_no");--> statement-breakpoint
CREATE INDEX "vouchers_office_date_idx" ON "vouchers" USING btree ("office_id","trx_date");--> statement-breakpoint
CREATE INDEX "audit_trail_org_at_idx" ON "audit_trail" USING btree ("org_id","at");--> statement-breakpoint
CREATE INDEX "correction_logs_kind_idx" ON "correction_logs" USING btree ("org_id","kind","created_at");--> statement-breakpoint
CREATE INDEX "process_runs_office_idx" ON "process_runs" USING btree ("office_id","started_at");--> statement-breakpoint
CREATE INDEX "refresh_tokens_user_idx" ON "refresh_tokens" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "roles_org_name_uq" ON "roles" USING btree ("org_id","name");--> statement-breakpoint
CREATE INDEX "sms_queue_org_status_idx" ON "sms_queue" USING btree ("org_id","status","queued_at");--> statement-breakpoint
CREATE UNIQUE INDEX "users_org_username_uq" ON "users" USING btree ("org_id","username");