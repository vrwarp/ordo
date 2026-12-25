import { api } from '@ordo/client';
import { create } from 'zustand';

/** Whether the hub has a key of a Bible service, so there is a copyright page to link to (design/31 W12). */
export const useBibleOn = create<{ on: boolean }>(() => ({ on: false }));

export async function checkBibleOn(): Promise<void> {
  try {
    const s = await api<{ configured: { esv: boolean; apiBible: boolean } }>('/bible');
    useBibleOn.setState({ on: s.configured.esv || s.configured.apiBible });
  } catch {
    // An older hub, or none: no link.
  }
}
