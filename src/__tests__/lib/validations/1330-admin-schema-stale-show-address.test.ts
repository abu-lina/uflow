import { describe, expect, it } from 'vitest';
import { providerEditUpdateSchema } from '@/lib/validations/adminSchemas';
import { buildBasicFieldsPayload } from '@/services/admin/providerEdit';

const PROVIDER_ID = '11111111-1111-4111-8111-111111111111';

describe('#1330 AC5: admin saves still work after show_address is gone', () => {
  it('a save that sends the full stored record (old showAddress included) is accepted and never forwards the flag', () => {
    const parsed = providerEditUpdateSchema.safeParse({
      providerId: PROVIDER_ID,
      providerName: 'Example Place',
      addressStreet: 'Example Street 1',
      addressCity: 'Example City',
      showAddress: false,
    });
    expect(parsed.success).toBe(true);
    if (!parsed.success) return;

    const payload = buildBasicFieldsPayload(parsed.data);
    expect(payload).toMatchObject({ address_street: 'Example Street 1' });
    expect(Object.keys(payload)).not.toContain('show_address');
  });
});
