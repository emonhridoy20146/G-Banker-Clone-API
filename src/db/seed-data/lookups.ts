/** Reference lists behind the drop-downs. [code, name, name_bn?] */
export const LOOKUPS: Record<string, Array<[string, string, string?]>> = {
  gender: [['F', 'Female', 'মহিলা'], ['M', 'Male', 'পুরুষ'], ['O', 'Others', 'অন্যান্য']],
  marital_status: [['unmarried', 'UnMarried'], ['married', 'Married'], ['widowed', 'Widow/Widower'], ['divorced', 'Divorced'], ['separated', 'Separated']],
  home_type: [['own', 'Own'], ['rented', 'Rented'], ['family', 'Family Owned'], ['other', 'Others']],
  education: [['none', 'Illiterate'], ['sign', 'Can Sign Only'], ['primary', 'Primary'], ['jsc', 'Class Eight'], ['ssc', 'SSC'], ['hsc', 'HSC'], ['graduate', 'Graduate'], ['masters', 'Post Graduate']],
  occupation: [['housewife', 'Housewife'], ['agriculture', 'Agriculture'], ['small_business', 'Small Business'], ['service', 'Service'], ['day_labour', 'Day Labour'], ['fishing', 'Fishing'], ['livestock', 'Livestock'], ['handicraft', 'Handicraft'], ['transport', 'Transport'], ['student', 'Student'], ['other', 'Others']],
  relation: [['husband', 'Husband'], ['wife', 'Wife'], ['son', 'Son'], ['daughter', 'Daughter'], ['father', 'Father'], ['mother', 'Mother'], ['brother', 'Brother'], ['sister', 'Sister'], ['father_in_law', 'Father in Law'], ['mother_in_law', 'Mother in Law'], ['other', 'Others']],
  ident_type: [['nid', 'National ID (NID)', 'জাতীয় পরিচয়পত্র (NID)'], ['birth', 'Birth Certificate', 'জন্ম নিবন্ধন সনদ'], ['passport', 'Passport', 'পাসপোর্ট'], ['driving', 'Driving Licence', 'ড্রাইভিং লাইসেন্স']],
  citizenship: [['BD', 'Bangladeshi'], ['other', 'Others']],
  member_type: [['member', 'Member'], ['non_member', 'Non Member']],
  mfs: [['yes', 'Yes'], ['no', 'No']],
  transaction_medium: [['bkash', 'bKash'], ['nagad', 'Nagad'], ['rocket', 'Rocket'], ['bank', 'Bank'], ['cash', 'Cash'], ['other', 'Others']],
  holiday_type: [['govt', 'Govt. Holiday'], ['weekly', 'Weekly Holiday'], ['special', 'Special Holiday'], ['org', 'Organization Holiday']],
  samity_type: [['female', 'Female'], ['male', 'Male'], ['mixed', 'Mixed']],
  collection_type: [['R', 'Regular'], ['S', 'Special']],
  cum_mis_item: [['loan', 'Loan'], ['savings', 'Savings'], ['member', 'Member']],
  center_type: [['samity', 'Samity'], ['center', 'Center']],
  death_type: [['guarantor', 'Gurantor'], ['member', 'Member']],
  welfare_activity: [['education', 'Education'], ['health', 'Health'], ['relief', 'Relief & Rehabilitation'], ['other', 'Others']],
  training_type: [['staff', 'Staff Training'], ['member', 'Member Training'], ['skill', 'Skill Development']],
  program: [['microcredit', 'Micro Credit'], ['microenterprise', 'Micro Enterprise'], ['agriculture', 'Agriculture'], ['other', 'Others']],
  recon_purpose: [['fund_transfer', 'Fund Transfer'], ['fund_receive', 'Fund Receive'], ['expense', 'Expense Sharing'], ['other', 'Others']],
  bank: [['sonali', 'Sonali Bank'], ['janata', 'Janata Bank'], ['agrani', 'Agrani Bank'], ['rupali', 'Rupali Bank'], ['krishi', 'Bangladesh Krishi Bank'], ['other', 'Other Bank']],
  sms_type: [['collection', 'Collection'], ['disbursement', 'Disbursement'], ['greetings', 'Greetings'], ['general', 'General']],
};

/** Lists that never change; served by /lookups but not stored. */
const DAYS_PER_WEEK = 7;
/** The week list starts on Saturday (day 6 when Sunday is 0). */
const SATURDAY = 6;
export const FIXED_LOOKUPS: Record<string, Array<{ code: string; name: string }>> = {
  weekdays: ['Saturday', 'Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday'].map((name, i) => ({ code: String((i + SATURDAY) % DAYS_PER_WEEK), name })),
  'voucher-types': [{ code: 'CA', name: 'Cash' }, { code: 'BA', name: 'Bank' }, { code: 'JV', name: 'Journal' }],
  'transaction-types': [{ code: 'cash', name: 'Cash' }, { code: 'bank', name: 'Bank' }, { code: 'journal', name: 'Journal' }],
  'acc-categories': [{ code: 'asset', name: 'Asset' }, { code: 'liability', name: 'Liability' }, { code: 'income', name: 'Income' }, { code: 'expenditure', name: 'Expenditure' }],
  'acc-modules': [{ code: 'accounting', name: 'Accounting' }, { code: 'loan', name: 'Loan' }, { code: 'savings', name: 'Savings' }],
  'office-levels': [{ code: 'branch', name: 'Branch Office' }, { code: 'area', name: 'Area Office' }, { code: 'zone', name: 'Zone Office' }, { code: 'head', name: 'Head Office' }],
  'product-types': [{ code: 'loan', name: 'Loan' }, { code: 'savings', name: 'Savings' }],
  'sc-calc-methods': [{ code: 'D', name: 'Declined' }, { code: 'F', name: 'Flat' }],
  'payment-frequencies': [{ code: 'W', name: 'Weekly' }, { code: 'M', name: 'Monthly' }, { code: 'D', name: 'Daily' }],
  'disbursement-types': [{ code: 'full', name: 'Once at a time' }, { code: 'partial', name: 'Partial' }],
  'trans-types': [{ code: 'cash', name: 'Cash' }, { code: 'bank', name: 'Bank' }],
  'member-statuses': [{ code: 'pending', name: 'Pending' }, { code: 'active', name: 'Active' }, { code: 'inactive', name: 'Inactive' }, { code: 'dropout', name: 'Dropout' }, { code: 'expired', name: 'Expired' }, { code: 'rejected', name: 'Rejected' }],
  'house-ownership': [{ code: 'own', name: 'নিজের' }, { code: 'others', name: 'অন্যের' }, { code: 'on_khas_land', name: 'খাস জমির উপর' }, { code: 'on_others_land', name: 'অন্যের জমির উপর' }],
  'water-sources': [{ code: 'tubewell', name: 'টিউবয়েল' }, { code: 'river', name: 'নদী' }, { code: 'canal', name: 'খাল' }, { code: 'pond', name: 'পুকুর' }, { code: 'filter', name: 'ফিল্টার' }, { code: 'psf', name: 'পিএসএফ' }, { code: 'rain', name: 'বৃষ্টির পানি' }, { code: 'supply', name: 'সাপ্লাই' }, { code: 'other', name: 'অন্যান্য' }],
};
