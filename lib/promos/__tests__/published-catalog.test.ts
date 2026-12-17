import { describe, expect, it } from 'vitest';
import { publishedCatalogSchema } from '../../subscriptions/workspace';
import { eligiblePlans } from '../model';

const id = 'a0000000-0000-4000-8000-000000000001';
const code = `pln_${'a'.repeat(32)}`;
const presentation = { priceLabel: 'exact', taxInclusive: false, badge: null, copy: null };
const learner = { plan: { id, code, productId: id }, revisionId: id, revisionNumber: 1,
  name: 'Learner Starter', audiences: ['individual'], purchaseMode: 'self_service',
  prices: [{ id, currency: 'INR', minorUnit: 2, amountMinor: 250000, intervalUnit: 'year', intervalCount: 1,
    quantityBasis: 'subscription', audiences: ['individual'] }], features: [], presentation };
const catalog = (plans: unknown[]) => ({ schemaVersion: 1, actorId: id, productId: id,
  tax: { kind: 'gst', rateBasisPoints: 1800, priceDisplay: 'exclusive' }, plans, nextCursor: null });

describe('published promo catalog compatibility', () => {
  it('loads eligible learner plans alongside current presentation terms and sales offers', () => {
    const result = publishedCatalogSchema.parse(catalog([
      { ...learner, presentation: { ...presentation, assessmentQuotaPeriod: 'billing_period', courseLtePreview: 'preview_only',
        addOnFeatureKeys: ['institution_recruiter_access'],
        featureDisclosures: [{ featureKey: 'assessment_attempts', description: 'Attempts reset each billing period.' }] } },
      { ...learner, purchaseMode: 'contact_sales', prices: [], presentation: { ...presentation, priceLabel: 'starting_at',
        salesStartingPrice: { currency: 'INR', minorUnit: 2, amountMinor: 100000, intervalUnit: 'year' } } },
    ]));
    expect(eligiblePlans(result.plans)).toEqual([{ code, name: 'Learner Starter', role: 'learner', baseMinor: 250000,
      intervalUnit: 'year', intervalCount: 1 }]);
  });

  it('keeps accepting older published plans without optional presentation terms', () => {
    expect(publishedCatalogSchema.safeParse(catalog([learner])).success).toBe(true);
  });

  it.each([
    { assessmentQuotaPeriod: 'invalid' },
    { salesStartingPrice: { currency: 'INR', minorUnit: 2, amountMinor: -1, intervalUnit: 'year' } },
    { unexpectedField: true },
  ])('rejects malformed or unknown presentation terms: %j', extra => {
    expect(publishedCatalogSchema.safeParse(catalog([{ ...learner, presentation: { ...presentation, ...extra } }])).success).toBe(false);
  });
});
