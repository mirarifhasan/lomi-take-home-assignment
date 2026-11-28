import type { Prisma } from '../../generated/prisma/client.js';

/** Everything a ValueView needs: the current review, and the previous version's value + review. */
export const VALUE_VIEW_INCLUDE = {
  current_review: true,
  previous_value: { include: { current_review: true, version: { select: { version_no: true } } } },
} satisfies Prisma.ExtractedValueInclude;

/** Hard stop when walking a value's history across versions (one hop per version). */
export const MAX_HISTORY_HOPS = 100;

/** One hop of a value's history: its reviews and the link to the previous version's value. */
export const HISTORY_NODE_SELECT = {
  id: true,
  previous_value_id: true,
  version: { select: { version_no: true } },
  reviews: true,
} satisfies Prisma.ExtractedValueSelect;
