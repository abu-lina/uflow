// LRI…PDI isolates keep an LTR value (address, phone, email) in order inside RTL sentences (ar, ur, ps).
export const ltr = (value: string) => `\u2066${value}\u2069`;
