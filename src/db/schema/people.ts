import { index, jsonb, pgTable, primaryKey, time, uniqueIndex } from 'drizzle-orm/pg-core';
import { audit, date, flag, id, int0, integer, money, qty, ref, text, ts } from './_helpers.js';
import { files, offices, organizations } from './core.js';
import { designations, products } from './setup.js';

const org = () => ref('org_id').notNull().references(() => organizations.id);
const office = () => ref('office_id').notNull().references(() => offices.id);

export const employees = pgTable(
  'employees',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    nameBn: text('name_bn'),
    designationId: ref('designation_id').references(() => designations.id),
    guardianName: text('guardian_name'),
    address: text('address'),
    phone: text('phone'),
    email: text('email'),
    gender: text('gender'),
    birthDate: date('birth_date'),
    joiningDate: date('joining_date'),
    status: text('status').notNull().default('active'),
    releaseDate: date('release_date'),
    ...audit(),
  },
  (t) => [uniqueIndex('employees_org_code_uq').on(t.orgId, t.code), index('employees_office_idx').on(t.officeId)],
);

export const employeeHistory = pgTable(
  'employee_history',
  {
    id: id(),
    orgId: org(),
    employeeId: ref('employee_id').notNull().references(() => employees.id),
    officeId: office(),
    joiningDate: date('joining_date').notNull(),
    releaseDate: date('release_date'),
    ...audit(),
  },
  (t) => [index('employee_history_employee_idx').on(t.employeeId)],
);

export const employeeOfficeMap = pgTable(
  'employee_office_map',
  {
    employeeId: ref('employee_id').notNull().references(() => employees.id),
    officeId: office(),
    ...audit(),
  },
  (t) => [primaryKey({ columns: [t.employeeId, t.officeId] })],
);

export const workingAreaLogs = pgTable('working_area_logs', {
  id: id(),
  orgId: org(),
  officeId: office(),
  programId: ref('program_id').references(() => memberCategories.id),
  workingArea: text('working_area'),
  noOfUpazila: int0('no_of_upazila'),
  noOfMunicipality: int0('no_of_municipality'),
  noOfVillage: int0('no_of_village'),
  selfEmploymentMale: int0('self_employment_male'),
  selfEmploymentFemale: int0('self_employment_female'),
  paidEmploymentMale: int0('paid_employment_male'),
  paidEmploymentFemale: int0('paid_employment_female'),
  paidEmploymentOutsideMale: int0('paid_employment_outside_male'),
  paidEmploymentOutsideFemale: int0('paid_employment_outside_female'),
  entryDate: date('entry_date'),
  ...audit(),
});

export const memberCategories = pgTable(
  'member_categories',
  {
    id: id(),
    orgId: org(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    shortName: text('short_name'),
    nameBn: text('name_bn'),
    savingsProductCode: text('savings_product_code'),
    admissionFee: money('admission_fee'),
    loanFormFee: money('loan_form_fee'),
    passbookFee: money('passbook_fee'),
    ...audit(),
  },
  (t) => [uniqueIndex('member_categories_org_code_uq').on(t.orgId, t.code)],
);

const address = () => ({
  countryId: ref('country_id'),
  divisionId: ref('division_id'),
  districtId: ref('district_id'),
  upazilaId: ref('upazila_id'),
  unionId: ref('union_id'),
  villageId: ref('village_id'),
  zipCode: text('zip_code'),
  address: text('address'),
});

export const centers = pgTable(
  'centers',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    code: text('code').notNull(),
    name: text('name').notNull(),
    centerType: text('center_type').notNull().default('samity'),
    samityType: text('samity_type'),
    collectionType: text('collection_type'),
    locationId: ref('location_id'),
    employeeId: ref('employee_id').references(() => employees.id),
    collectionDay: integer('collection_day'),
    collectionDate: date('collection_date'),
    openingDate: date('opening_date'),
    centerTime: time('center_time'),
    status: text('status').notNull().default('active'),
    categoryId: ref('category_id').references(() => memberCategories.id),
    ...address(),
    centerChief: text('center_chief'),
    assoCenterChief: text('asso_center_chief'),
    panelMember: text('panel_member'),
    ...audit(),
  },
  (t) => [uniqueIndex('centers_office_code_uq').on(t.officeId, t.code), index('centers_employee_idx').on(t.employeeId)],
);

export const groups = pgTable(
  'groups',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    code: text('code').notNull(),
    formationDate: date('formation_date'),
    status: text('status').notNull().default('active'),
    ...audit(),
  },
  (t) => [uniqueIndex('groups_office_code_uq').on(t.officeId, t.code)],
);

export const passbookStocks = pgTable('passbook_stocks', {
  id: id(),
  orgId: org(),
  officeId: office(),
  lotNo: text('lot_no').notNull(),
  qty: int0('qty'),
  startingNo: int0('starting_no'),
  lastIssueNo: int0('last_issue_no'),
  ...audit(),
});

export const members = pgTable(
  'members',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: ref('center_id').notNull().references(() => centers.id),
    groupId: ref('group_id').references(() => groups.id),
    categoryId: ref('category_id').notNull().references(() => memberCategories.id),
    code: text('code').notNull(),
    oldCode: text('old_code'),
    name: text('name').notNull(),
    nameBn: text('name_bn'),
    fatherName: text('father_name'),
    fatherNameBn: text('father_name_bn'),
    motherName: text('mother_name'),
    motherNameBn: text('mother_name_bn'),
    spouseName: text('spouse_name'),
    maritalStatus: text('marital_status'),
    preCountryId: ref('pre_country_id'),
    preDivisionId: ref('pre_division_id'),
    preDistrictId: ref('pre_district_id'),
    preUpazilaId: ref('pre_upazila_id'),
    preUnionId: ref('pre_union_id'),
    preVillageId: ref('pre_village_id'),
    preZipCode: text('pre_zip_code'),
    preAddress: text('pre_address'),
    sameAsPresent: flag('same_as_present'),
    perCountryId: ref('per_country_id'),
    perDivisionId: ref('per_division_id'),
    perDistrictId: ref('per_district_id'),
    perUpazilaId: ref('per_upazila_id'),
    perUnionId: ref('per_union_id'),
    perVillageId: ref('per_village_id'),
    perZipCode: text('per_zip_code'),
    perAddress: text('per_address'),
    nationalId: text('national_id'),
    smartCardNo: text('smart_card_no'),
    identTypeId: text('ident_type_id'),
    otherIdNo: text('other_id_no'),
    birthDate: date('birth_date'),
    placeOfBirthId: ref('place_of_birth_id'),
    citizenship: text('citizenship'),
    gender: text('gender'),
    joiningDate: date('joining_date').notNull(),
    homeType: text('home_type'),
    education: text('education'),
    familyMemberCount: int0('family_member_count'),
    email: text('email'),
    phone: text('phone'),
    familyContactNo: text('family_contact_no'),
    referenceName: text('reference_name'),
    coApplicantName: text('co_applicant_name'),
    occupation: text('occupation'),
    totalWealth: money('total_wealth'),
    memberType: text('member_type'),
    tin: text('tin'),
    taxAmount: money('tax_amount'),
    usesMfs: text('uses_mfs'),
    transactionMedium: text('transaction_medium'),
    photoFileId: ref('photo_file_id').references(() => files.id),
    thumbFileId: ref('thumb_file_id').references(() => files.id),
    signatureFileId: ref('signature_file_id').references(() => files.id),
    status: text('status').notNull().default('pending'),
    approvalDate: date('approval_date'),
    approvedAt: ts('approved_at'),
    approvedBy: ref('approved_by'),
    admissionFee: money('admission_fee'),
    passbookFee: money('passbook_fee'),
    loanFormFee: money('loan_form_fee'),
    releaseDate: date('release_date'),
    ...audit(),
  },
  (t) => [
    uniqueIndex('members_org_code_uq').on(t.orgId, t.code),
    index('members_center_idx').on(t.centerId),
    index('members_office_status_idx').on(t.officeId, t.status),
    index('members_national_id_idx').on(t.nationalId),
  ],
);

export const passbookRegisters = pgTable(
  'passbook_registers',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: ref('center_id').notNull().references(() => centers.id),
    memberId: ref('member_id').notNull().references(() => members.id),
    stockId: ref('stock_id').notNull().references(() => passbookStocks.id),
    passbookNo: integer('passbook_no').notNull(),
    issueDate: date('issue_date').notNull(),
    ...audit(),
  },
  (t) => [uniqueIndex('passbook_registers_uq').on(t.stockId, t.passbookNo), index('passbook_registers_member_idx').on(t.memberId)],
);

const member = () => ref('member_id').notNull().references(() => members.id, { onDelete: 'cascade' });

export const memberFamilyMembers = pgTable(
  'member_family_members',
  {
    id: id(),
    memberId: member(),
    name: text('name').notNull(),
    age: integer('age'),
    gender: text('gender'),
    relation: text('relation'),
    occupation: text('occupation'),
    secondOccupation: text('second_occupation'),
    canWriteLetter: flag('can_write_letter'),
    canWriteAddress: flag('can_write_address'),
    finishedClassFive: flag('finished_class_five'),
    droppedBeforeFive: flag('dropped_before_five'),
    studying: flag('studying'),
    canSign: flag('can_sign'),
    nationalId: text('national_id'),
    mobile: text('mobile'),
    maritalStatus: text('marital_status'),
    disabled: flag('disabled'),
    socialSecurity: text('social_security'),
    ...audit(),
  },
  (t) => [index('member_family_members_member_idx').on(t.memberId)],
);

export const memberHouseInfos = pgTable('member_house_infos', {
  id: id(),
  memberId: member().unique(),
  wallMaterials: text('wall_materials').array().notNull().default([]),
  roofMaterials: text('roof_materials').array().notNull().default([]),
  ownership: text('ownership'),
  homesteadDecimal: qty('homestead_decimal'),
  houseCount: int0('house_count'),
  mainHouseRooms: int0('main_house_rooms'),
  otherHouses: text('other_houses'),
  roofNote: text('roof_note'),
  wallNote: text('wall_note'),
  floorNote: text('floor_note'),
  ...audit(),
});

export const memberLandInfos = pgTable('member_land_infos', {
  id: id(),
  memberId: member().unique(),
  landTypes: text('land_types').array().notNull().default([]),
  borgaCondition: text('borga_condition'),
  ...audit(),
});

export const memberAssetInfos = pgTable('member_asset_infos', {
  id: id(),
  memberId: member().unique(),
  cow: int0('cow'),
  goat: int0('goat'),
  sheep: int0('sheep'),
  duck: int0('duck'),
  hen: int0('hen'),
  otherLivestock: int0('other_livestock'),
  bed: int0('bed'),
  chair: int0('chair'),
  tableCount: int0('table_count'),
  cycle: int0('cycle'),
  radio: int0('radio'),
  ornament: int0('ornament'),
  otherAsset: int0('other_asset'),
  agriLandDecimal: qty('agri_land_decimal'),
  pondLandDecimal: qty('pond_land_decimal'),
  fallowLandDecimal: qty('fallow_land_decimal'),
  ...audit(),
});

export const memberOtherInfos = pgTable('member_other_infos', {
  id: id(),
  memberId: member().unique(),
  waterSource: text('water_source'),
  hasLatrine: flag('has_latrine'),
  ...audit(),
});

export const memberLegacyDetails = pgTable(
  'member_legacy_details',
  { id: id(), memberId: member(), panel: text('panel').notNull(), data: jsonb('data').notNull().default({}), ...audit() },
  (t) => [uniqueIndex('member_legacy_details_uq').on(t.memberId, t.panel)],
);

export const expireInfos = pgTable(
  'expire_infos',
  {
    id: id(),
    orgId: org(),
    officeId: office(),
    centerId: ref('center_id').notNull().references(() => centers.id),
    memberId: ref('member_id').notNull().references(() => members.id),
    deathType: text('death_type').notNull(),
    productId: ref('product_id').references(() => products.id),
    relation: text('relation'),
    expiryName: text('expiry_name'),
    expireDate: date('expire_date').notNull(),
    causeOfDeath: text('cause_of_death'),
    ...audit(),
  },
  (t) => [index('expire_infos_member_idx').on(t.memberId)],
);
