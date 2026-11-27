/** Result of one callback HTTP request, before retry decisions. */
export type CallbackOutcome =
  | { kind: 'ok'; data: unknown }
  | { kind: 'stale' | 'rejected' | 'transient'; message: string };
