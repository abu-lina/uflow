// Operator details shown on /impressum, /privacy-policy and /terms.
// The operator is a private person, not a business entity; these details are published in the Impressum.
export const LEGAL_OPERATOR = {
  name: 'Naveed Rafiq',
  street: 'Robert-Mayer-Straße 98',
  city: '70191 Stuttgart',
  email: 'support@ummahflow.com',
  phone: '+49 152 04053264',
} as const;

export const LEGAL_ADDRESS_LINE = `${LEGAL_OPERATOR.street}, ${LEGAL_OPERATOR.city}`;
