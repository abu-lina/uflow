// Operator details shown on /impressum, /privacy-policy and /terms.
// Must match the Gewerbe registration at launch (#1127).
export const LEGAL_OPERATOR = {
  name: 'Naveed Rafiq',
  street: 'Robert-Mayer-Straße 98',
  city: '70191 Stuttgart',
  email: 'support@ummahflow.com',
  phone: '+49 152 04053264',
} as const;

export const LEGAL_ADDRESS_LINE = `${LEGAL_OPERATOR.street}, ${LEGAL_OPERATOR.city}`;

// LRI…PDI isolates keep an LTR value (address, phone, email) in order inside RTL sentences (ar, ur, ps).
export const ltr = (value: string) => `\u2066${value}\u2069`;
