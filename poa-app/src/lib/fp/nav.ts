// Console navigation (our own grouping, not the docs' order): areas in the left rail, sections inside each area.

export type NavItem = { resource: string; label: string }
export type NavArea = { key: string; label: string; icon: string; sections: { title: string; items: NavItem[] }[] }

export const AREAS: NavArea[] = [
  { key: 'investors', label: 'Investors', icon: 'users', sections: [
    { title: 'Profile', items: [{ resource: 'investor-profiles', label: 'Profiles' }, { resource: 'related-parties', label: 'Nominees' },
      { resource: 'email-addresses', label: 'Email addresses' }, { resource: 'phone-numbers', label: 'Phone numbers' }, { resource: 'addresses', label: 'Addresses' }] },
    { title: 'Accounts', items: [{ resource: 'bank-accounts', label: 'Bank accounts' }, { resource: 'investment-accounts', label: 'Investment accounts' }] },
  ] },
  { key: 'orders', label: 'Orders', icon: 'orders', sections: [
    { title: 'One-time orders', items: [{ resource: 'purchases', label: 'Purchases' }, { resource: 'redemptions', label: 'Redemptions' }, { resource: 'switches', label: 'Switches' }] },
  ] },
  { key: 'systematic', label: 'SIPs', icon: 'repeat', sections: [
    { title: 'Systematic plans', items: [{ resource: 'purchase-plans', label: 'SIP' }, { resource: 'redemption-plans', label: 'SWP' }, { resource: 'switch-plans', label: 'STP' }] },
    { title: 'Changes', items: [{ resource: 'plan-modifications', label: 'Plan changes' }] },
  ] },
  { key: 'payments', label: 'Payments', icon: 'card', sections: [
    { title: 'Collect', items: [{ resource: 'payments', label: 'Payments' }, { resource: 'mandates', label: 'Mandates' }] },
    { title: 'Sandbox', items: [{ resource: 'simulate', label: 'Simulate' }] },
  ] },
  { key: 'reports', label: 'Reports', icon: 'chart', sections: [
    { title: 'Other reports', items: [{ resource: 'type-summary', label: 'Transaction type summary' }, { resource: 'aum-summary', label: 'Category AUM' },
      { resource: 'transaction-list', label: 'Transaction list' }, { resource: 'purchase-list', label: 'Purchase list' },
      { resource: 'redemption-list', label: 'Redemption list' }] },
    { title: 'App reports', items: [{ resource: 'kyc-report', label: 'KYC report' }] },
  ] },
  { key: 'setup', label: 'Setup', icon: 'settings', sections: [
    { title: 'Distributor', items: [{ resource: 'partners', label: 'Partners' }] },
    { title: 'Folios', items: [{ resource: 'folio-input-details', label: 'Folio inputs' }, { resource: 'settlement-details', label: 'Settlement details' }] },
  ] },
]

export const areaOf = (resource: string | null | undefined) =>
  AREAS.find((a) => a.sections.some((s) => s.items.some((i) => i.resource === resource)))
export const firstResource = (a: NavArea) => a.sections[0].items[0].resource
