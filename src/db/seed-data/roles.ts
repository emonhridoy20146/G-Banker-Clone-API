/**
 * Default roles and their page permissions. Each rule gets a depth-2 page key (e.g. "members.members")
 * and answers the access level: full, read-only or none. Super Admin passes every check and needs no rule.
 * The organisation can change any role afterwards on Security > Security Permission.
 */
export type Level = 'full' | 'readonly' | null;
type Rule = (key: string) => Level;

/** Seeded roles, in the order the user form lists them (the list is sorted by name). */
export const ROLE_NAMES = [
  'Accountant', 'Administrator', 'AIS HQ', 'Area Manager', 'FO', 'HO IT', 'Manager', 'MIS HQ', 'MIS Zone', 'Operator', 'P. Manager', 'PKSF User',
  'Super Admin', 'Zonal Manager',
] as const;
export const SUPER_ADMIN = 'Super Admin';

/** The day-to-day branch work: setup, offices, members, opening entries, transactions, transfers, accounts and processes. */
const OPERATIONS = ['setup', 'offices', 'members', 'opening-entries', 'transactions', 'transfers', 'accounts', 'process'];

const inMenu = (key: string, menus: readonly string[]): boolean => menus.some((menu) => key.startsWith(`${menu}.`));

/** Every role may change its own password and read the help pages. */
const personal: Rule = (key) => {
  if (key === 'security.change-password') return 'full';
  return inMenu(key, ['help']) ? 'readonly' : null;
};

/** Builds a rule from menus (or single pages) with full access, then menus with read-only access. */
const rule = (full: readonly string[], readonly: readonly string[] = []): Rule => (key) => {
  if (full.includes(key) || inMenu(key, full)) return 'full';
  if (readonly.includes(key) || inMenu(key, readonly)) return 'readonly';
  return personal(key);
};

/** Supervisors: see everything of their offices, run every report, approve members. */
const supervisor = rule(['reports', 'members.member-approvals', 'security.audit-trail'], [...OPERATIONS, 'audit-log']);

export const ROLE_RULES: Readonly<Record<string, Rule>> = {
  Administrator: () => 'full',
  // Branch manager: all branch work and reports; of the security screens only the audit trail.
  Manager: (key) => (key.startsWith('security.') && key !== 'security.audit-trail' ? personal(key) : 'full'),
  Accountant: rule(['accounts', 'process', 'reports', 'audit-log'], ['setup', 'offices', 'members', 'opening-entries', 'transactions', 'transfers']),
  // Field officer: members, savings opening, disbursement and collections of their samities.
  FO: rule(
    ['members.members', 'members.member-details', 'members.only-members-info', 'members.memberpassbook', 'transactions.disbursements', 'transactions.collections',
      'opening-entries.savings-account-opening'],
    ['reports.ledger', 'reports.daily', 'reports.weekly', 'offices.samitys', 'members.member-groups'],
  ),
  // Data entry operator: members, opening entries, transactions and transfers; reads offices; runs reports.
  Operator: rule(['members', 'opening-entries', 'transactions', 'transfers', 'reports'], ['offices', 'setup']),
  'Area Manager': supervisor,
  'Zonal Manager': supervisor,
  'P. Manager': supervisor,
  // Head-office accounts (AIS): accounting, processes, reports and logs; reads the rest.
  'AIS HQ': rule(['accounts', 'process', 'reports', 'audit-log'], OPERATIONS),
  // Head-office MIS: product and system setup, reports; reads the rest.
  'MIS HQ': rule(['setup', 'reports'], [...OPERATIONS, 'audit-log', 'sms']),
  // Zone MIS: reports; reads the rest.
  'MIS Zone': rule(['reports'], OPERATIONS),
  // Head-office IT: users, roles, permissions, setup, SMS and logs; reads the rest.
  'HO IT': rule(['security', 'setup', 'sms', 'audit-log', 'reports'], OPERATIONS),
  // Regulator / funder user: reports only.
  'PKSF User': rule([], ['reports']),
};
