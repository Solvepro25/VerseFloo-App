import { z } from 'zod';
import { planStructure, urls, useMocks } from '@versefloo/config';
import { apiRequest } from '@versefloo/api-types/client';
import { Plan } from '@versefloo/api-types/app';

export type PublicPlan = z.infer<typeof Plan>;

/** Plans without prices (loading, mock mode, or API unreachable): every price shows as unavailable. */
export const unpricedPlans: PublicPlan[] = planStructure.map((p) => ({ ...p, features: [...p.features], monthlyPrice: null, annualPrice: null, available: { monthly: false, annual: false }, popular: Boolean(p.popular) }));

/** GET /v1/public/plans: published prices from the database (null = not available yet). */
export async function listPublicPlans(signal?: AbortSignal): Promise<PublicPlan[]> {
  if (useMocks || !urls.api) return unpricedPlans;
  return apiRequest(urls.api, '/v1/public/plans', z.array(Plan), { signal });
}
