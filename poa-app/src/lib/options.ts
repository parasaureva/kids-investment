import type { Option } from '@/components/ui'

// Dropdown options shared by the sign-up screens (/about, /onboarding). FinPrim's values.
export const opts = (pairs: [string, string][]): Option[] => pairs.map(([value, label]) => ({ value, label }))
// FinPrim's values (Create an Investor Profile).
export const GENDER = opts([['male', 'Male'], ['female', 'Female'], ['transgender', 'Transgender']])
export const OCCUPATION = opts([['private_sector_service', 'Private sector'], ['public_sector_service', 'Public sector'], ['government_service', 'Government'],
  ['business', 'Business'], ['professional', 'Professional'], ['service', 'Service'], ['doctor', 'Doctor'], ['agriculture', 'Agriculture'],
  ['retired', 'Retired'], ['house_wife', 'Homemaker'], ['student', 'Student'], ['forex_dealer', 'Forex dealer'], ['others', 'Other']])
export const INCOME = opts([['upto_1lakh', 'Up to ₹1 lakh'], ['above_1lakh_upto_5lakh', '₹1–5 lakh'], ['above_5lakh_upto_10lakh', '₹5–10 lakh'],
  ['above_10lakh_upto_25lakh', '₹10–25 lakh'], ['above_25lakh_upto_1cr', '₹25 lakh–1 crore'], ['above_1cr', 'Above ₹1 crore']])
export const PEP = opts([['not_applicable', 'Not politically exposed'], ['pep_exposed', 'I am politically exposed'], ['pep_related', 'Related to a politically exposed person']])
export const WEALTH = opts([['salary', 'Salary'], ['business', 'Business'], ['gift', 'Gift'], ['ancestral_property', 'Ancestral property'],
  ['rental_income', 'Rent'], ['prize_money', 'Prize money'], ['royalty', 'Royalty'], ['others', 'Other']])
// FinPrim's values (Create a Related Party).
export const RELATIONSHIP = opts([['spouse', 'Spouse'], ['son', 'Son'], ['daughter', 'Daughter'], ['father', 'Father'], ['mother', 'Mother'],
  ['brother', 'Brother'], ['sister', 'Sister'], ['grand_son', 'Grandson'], ['grand_daughter', 'Granddaughter'], ['grand_father', 'Grandfather'],
  ['grand_mother', 'Grandmother'], ['father_in_law', 'Father-in-law'], ['mother_in_law', 'Mother-in-law'], ['son_in_law', 'Son-in-law'],
  ['daughter_in_law', 'Daughter-in-law'], ['brother_in_law', 'Brother-in-law'], ['sister_in_law', 'Sister-in-law'], ['uncle', 'Uncle'],
  ['aunt', 'Aunt'], ['nephew', 'Nephew'], ['niece', 'Niece'], ['court_appointed_legal_guardian', 'Court-appointed guardian'], ['others', 'Other']])
