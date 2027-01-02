import { api } from '@ordo/client';
import { newId, type Plan } from '@ordo/domain';
import { useState } from 'react';
import { duplicatePlanPayload, newPlanName, nextSundayIso } from '../../lib/plans.ts';
import { upsertLocal } from '../../state/library.ts';
import { errorText, toast } from '../../state/toasts.ts';

/** Make a plan, new or a copy, on the hub; `made` gets it. One at a time: a double click makes one. */
export function useMakePlan(made: (p: Plan) => void) {
  const [busy, setBusy] = useState(false);

  const post = async (json: object, doing: string) => {
    if (busy) return;
    setBusy(true);
    try {
      const p = await api<Plan>('/plans', { method: 'POST', json });
      upsertLocal('plans', p);
      made(p);
    } catch (e) {
      toast(`Could not ${doing} plan: ${errorText(e)}`, 'error');
    } finally {
      setBusy(false);
    }
  };

  return {
    busy,
    create: (name = '') => {
      const serviceDate = nextSundayIso();
      const json = {
        id: newId(),
        rev: 1,
        name: name.trim() || newPlanName(serviceDate),
        items: [],
        serviceDate,
      };
      return post(json, 'create the');
    },
    duplicate: (p: Plan) => post(duplicatePlanPayload(p), 'duplicate the'),
  };
}
