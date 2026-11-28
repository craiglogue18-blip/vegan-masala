import { kv } from '@vercel/kv';
import { checkedRevision, key, type Revision } from '@/lib/publisher/content';

type RevisionRequest = { slug: string; stage: 'draft' | 'published' };

// Admin reads must be fresh: never substitute source content or a cached draft
// after a failed read, since that could invite overwriting a real saved draft.
export async function readAdminRevisions(requests: RevisionRequest[]): Promise<(Revision | null)[]> {
  if (!requests.length) return [];
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const values = await Promise.race([
      kv.mget<unknown[]>(...requests.map(({ slug, stage }) => key(slug, stage))),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Administrator storage read timed out')), 5000);
      }),
    ]);
    if (!Array.isArray(values) || values.length !== requests.length) {
      throw new Error('Invalid administrator storage response');
    }
    // A missing key is null; malformed data must not masquerade as no draft.
    return values.map(checkedRevision);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}
