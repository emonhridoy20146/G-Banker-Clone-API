import { index, jsonb, pgTable, primaryKey, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, flag, id, int0, integer, money, ref, text, ts } from './_helpers.js';
import { offices, organizations } from './core.js';
import { centers, employees, members } from './people.js';
import { loans } from './finance.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);

export const roles = pgTable(
  'roles',
  { id: id(), orgId: org(), name: text('name').notNull(), isSystem: flag('is_system'), isSuperAdmin: flag('is_super_admin'), ...audit() },
  (t) => [uniqueIndex('roles_org_name_uq').on(t.orgId, t.name)],
);

export const users = pgTable(
  'users',
  {
    id: id(),
    orgId: org(),
    username: text('username').notNull(),
    fullName: text('full_name').notNull(),
    email: text('email'),
    passwordHash: text('password_hash').notNull(),
    roleId: ref('role_id').notNull().references(() => roles.id),
    employeeId: ref('employee_id').references(() => employees.id),
    isActive: flag('is_active', true),
    /** Owner of the install: may create and manage organisations. */
    isPlatformAdmin: flag('is_platform_admin'),
    lastLoginAt: ts('last_login_at'),
    failedLoginCount: int0('failed_login_count'),
    lockedUntil: ts('locked_until'),
    ...audit(),
  },
  (t) => [uniqueIndex('users_org_username_uq').on(t.orgId, t.username)],
);

export const pages = pgTable('pages', {
  id: id(),
  key: text('key').notNull().unique(),
  menu: text('menu').notNull(),
  parentKey: text('parent_key'),
  name: text('name').notNull(),
  depth: integer('depth').notNull(),
  route: text('route'),
  sortOrder: int0('sort_order'),
  inSidebar: flag('in_sidebar', true),
  reportSlug: text('report_slug'),
});

export const orgPages = pgTable(
  'org_pages',
  { orgId: org(), pageId: ref('page_id').notNull().references(() => pages.id, { onDelete: 'cascade' }) },
  (t) => [primaryKey({ columns: [t.orgId, t.pageId] })],
);

export const rolePermissions = pgTable(
  'role_permissions',
  {
    roleId: ref('role_id').notNull().references(() => roles.id, { onDelete: 'cascade' }),
    pageId: ref('page_id').notNull().references(() => pages.id, { onDelete: 'cascade' }),
    level: text('level').notNull().default('readonly'),
  },
  (t) => [primaryKey({ columns: [t.roleId, t.pageId] })],
);

export const refreshTokens = pgTable(
  'refresh_tokens',
  {
    id: id(),
    userId: ref('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    officeId: ref('office_id'),
    tokenHash: text('token_hash').notNull().unique(),
    expiresAt: ts('expires_at').notNull(),
    revokedAt: ts('revoked_at'),
    ip: text('ip'),
    userAgent: text('user_agent'),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('refresh_tokens_user_idx').on(t.userId)],
);

export const auditTrail = pgTable(
  'audit_trail',
  {
    id: id(),
    orgId: org(),
    officeId: ref('office_id'),
    userId: ref('user_id'),
    at: ts('at').notNull().defaultNow(),
    ip: text('ip'),
    page: text('page'),
    action: text('action').notNull(),
    requestType: text('request_type'),
    url: text('url'),
    detail: jsonb('detail'),
  },
  (t) => [index('audit_trail_org_at_idx').on(t.orgId, t.at)],
);

export const correctionLogs = pgTable(
  'correction_logs',
  {
    id: id(),
    orgId: org(),
    officeId: ref('office_id').notNull().references(() => offices.id),
    userId: ref('user_id'),
    kind: text('kind').notNull(),
    businessDate: date('business_date'),
    refTable: text('ref_table'),
    refId: ref('ref_id'),
    before: jsonb('before').notNull().default({}),
    after: jsonb('after').notNull().default({}),
    createdAt: ts('created_at').notNull().defaultNow(),
  },
  (t) => [index('correction_logs_kind_idx').on(t.orgId, t.kind, t.createdAt)],
);

export const processRuns = pgTable(
  'process_runs',
  {
    id: id(),
    orgId: org(),
    officeId: ref('office_id').notNull().references(() => offices.id),
    slug: text('slug').notNull(),
    businessDate: date('business_date'),
    params: jsonb('params'),
    status: text('status').notNull().default('running'),
    message: text('message'),
    startedAt: ts('started_at').notNull().defaultNow(),
    finishedAt: ts('finished_at'),
    runBy: ref('run_by'),
  },
  (t) => [index('process_runs_office_idx').on(t.officeId, t.startedAt)],
);

export const smsConfig = pgTable('sms_config', {
  id: id(),
  orgId: org().unique(),
  provider: text('provider').notNull().default('twilio'),
  accountSid: text('account_sid'),
  authTokenEnc: text('auth_token_enc'),
  phoneNo: text('phone_no'),
  isActive: flag('is_active', true),
  ...audit(),
});

export const smsQueue = pgTable(
  'sms_queue',
  {
    id: id(),
    orgId: org(),
    officeId: ref('office_id').references(() => offices.id),
    memberId: ref('member_id').references(() => members.id),
    mobileNo: text('mobile_no').notNull(),
    message: text('message').notNull(),
    smsType: text('sms_type').notNull().default('general'),
    status: text('status').notNull().default('not_sent'),
    messageLength: int0('message_length'),
    smsCount: int0('sms_count'),
    queuedAt: ts('queued_at').notNull().defaultNow(),
    sentAt: ts('sent_at'),
    error: text('error'),
    ...audit(),
  },
  (t) => [index('sms_queue_org_status_idx').on(t.orgId, t.status, t.queuedAt)],
);

export const paymentLogs = pgTable('payment_logs', {
  id: id(),
  orgId: org(),
  officeId: ref('office_id').references(() => offices.id),
  centerId: ref('center_id').references(() => centers.id),
  loanId: ref('loan_id').references(() => loans.id),
  paidAt: ts('paid_at').notNull().defaultNow(),
  currency: text('currency').notNull().default('BDT'),
  amount: money('amount'),
  withheld: money('withheld'),
  paymentIdentity: text('payment_identity'),
});
