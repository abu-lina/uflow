// LRI…PDI isolates keep an LTR value (address, phone, email) in order inside RTL sentences (ar, ur, ps).
export const ltr = (value: string) => `\u2066${value}\u2069`;

const RTL_LOCALES = ['ar', 'ur', 'ps'];

// Isolate only in RTL locales; LTR text stays free of hidden characters so copy-paste is clean.
export const ltrFor = (language: string) =>
  RTL_LOCALES.includes(language) ? ltr : (value: string) => value;
