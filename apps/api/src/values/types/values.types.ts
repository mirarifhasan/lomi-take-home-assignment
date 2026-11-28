import type { Prisma } from '../../generated/prisma/client.js';
import type { HISTORY_NODE_SELECT, VALUE_VIEW_INCLUDE } from '../constants/values.constants.js';

export type ValueRow = Prisma.ExtractedValueGetPayload<{ include: typeof VALUE_VIEW_INCLUDE }>;

export type HistoryNode = Prisma.ExtractedValueGetPayload<{ select: typeof HISTORY_NODE_SELECT }>;
