import { index, jsonb, pgTable, primaryKey, unique, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, flag, id, int0, integer, ref, text } from './_helpers.js';

/** Default first month of the fiscal year (July, as in Bangladesh). */
const JULY = 7;

export const organizations = pgTable('organizations', {
  id: id(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  nameBn: text('name_bn'),
  appTitle: text('app_title'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  logoFileId: ref('logo_file_id'),
  currency: text('currency').notNull().default('BDT'),
  fiscalYearStartMonth: integer('fiscal_year_start_month').notNull().default(JULY),
  isActive: flag('is_active', true),
  ...audit(),
});

export const offices = pgTable(
  'offices',
  {
    id: id(),
    orgId: ref('org_id').notNull().references(() => organizations.id),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameBn: text('name_bn'),
    level: integer('level').notNull(),
    parentId: ref('parent_id'),
    firstLevelId: ref('first_level_id'),
    secondLevelId: ref('second_level_id'),
    thirdLevelId: ref('third_level_id'),
    fourthLevelId: ref('fourth_level_id'),
    operationStartDate: date('operation_start_date'),
    location: text('location'),
    address: text('address'),
    postCode: text('post_code'),
    unionId: ref('union_id'),
    email: text('email'),
    phone: text('phone'),
    investorId: ref('investor_id'),
    isHeadOffice: flag('is_head_office'),
    isProjectOffice: flag('is_project_office'),
    isActive: flag('is_active', true),
    ...audit(),
  },
  (t) => [uniqueIndex('offices_org_code_uq').on(t.orgId, t.code), index('offices_parent_idx').on(t.parentId)],
);

const geo = () => ({ id: id(), code: text('code'), name: text('name').notNull(), nameBn: text('name_bn') });
export const geoCountries = pgTable('geo_countries', { ...geo() });
export const geoDivisions = pgTable('geo_divisions', { ...geo(), countryId: ref('country_id').notNull().references(() => geoCountries.id) }, (t) => [index('geo_divisions_parent_idx').on(t.countryId)]);
export const geoDistricts = pgTable('geo_districts', { ...geo(), divisionId: ref('division_id').notNull().references(() => geoDivisions.id) }, (t) => [index('geo_districts_parent_idx').on(t.divisionId)]);
export const geoUpazilas = pgTable('geo_upazilas', { ...geo(), districtId: ref('district_id').notNull().references(() => geoDistricts.id) }, (t) => [index('geo_upazilas_parent_idx').on(t.districtId)]);
export const geoUnions = pgTable('geo_unions', { ...geo(), upazilaId: ref('upazila_id').notNull().references(() => geoUpazilas.id) }, (t) => [index('geo_unions_parent_idx').on(t.upazilaId)]);
export const geoVillages = pgTable('geo_villages', { ...geo(), unionId: ref('union_id').notNull().references(() => geoUnions.id) }, (t) => [index('geo_villages_parent_idx').on(t.unionId)]);

export const lookups = pgTable(
  'lookups',
  {
    id: id(),
    orgId: ref('org_id').references(() => organizations.id),
    type: text('type').notNull(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameBn: text('name_bn'),
    sortOrder: int0('sort_order'),
    isActive: flag('is_active', true),
    ...audit(),
  },
  (t) => [unique('lookups_uq').on(t.orgId, t.type, t.code).nullsNotDistinct(), index('lookups_type_idx').on(t.type)],
);

export const files = pgTable('files', {
  id: id(),
  orgId: ref('org_id').notNull().references(() => organizations.id),
  storageKey: text('storage_key').notNull().unique(),
  url: text('url'),
  originalName: text('original_name'),
  mimeType: text('mime_type').notNull(),
  sizeBytes: integer('size_bytes').notNull(),
  kind: text('kind').notNull().default('document'),
  ownerTable: text('owner_table'),
  ownerId: ref('owner_id'),
  ...audit(),
});

export const settings = pgTable(
  'settings',
  {
    orgId: ref('org_id').notNull().references(() => organizations.id),
    key: text('key').notNull(),
    value: jsonb('value').notNull(),
    ...audit(),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.key] })],
);

export const counters = pgTable(
  'counters',
  {
    orgId: ref('org_id').notNull().references(() => organizations.id),
    scope: text('scope').notNull(),
    key: text('key').notNull(),
    value: ref('value').notNull().default(0),
  },
  (t) => [primaryKey({ columns: [t.orgId, t.scope, t.key] })],
);
