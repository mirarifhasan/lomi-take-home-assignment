import type {
  DocumentDetail,
  DocumentSummary,
  DocumentType,
  HealthData,
  RetryResult,
  ReviewValueBody,
  UploadResult,
  ValueView,
  VersionDetail,
} from '@lomi/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, postForm, postJson } from './client.js';

/** Poll only while something is in flight; Postgres is the truth, so polling survives any restart. */
const POLL_MS = 1500;
const inFlight = (status: string) => status === 'queued' || status === 'extracting';

export const keys = {
  documents: ['documents'] as const,
  document: (id: string) => ['documents', id] as const,
  version: (id: string, n: number) => ['documents', id, 'versions', n] as const,
  health: ['health'] as const,
};

export function useDocuments() {
  return useQuery({
    queryKey: keys.documents,
    queryFn: () => api<DocumentSummary[]>('/v1/documents'),
    refetchInterval: (query) => (query.state.data?.some((d) => inFlight(d.current_version.status)) ? POLL_MS : false),
  });
}

export function useDocument(id: string) {
  return useQuery({
    queryKey: keys.document(id),
    queryFn: () => api<DocumentDetail>(`/v1/documents/${encodeURIComponent(id)}`),
    refetchInterval: (query) => (query.state.data && inFlight(query.state.data.current_version.status) ? POLL_MS : false),
  });
}

/** A version with its parsed text and values. Invalidating the document (prefix key) refreshes it too. */
export function useVersion(id: string, versionNo: number | null) {
  return useQuery({
    queryKey: keys.version(id, versionNo ?? 0),
    queryFn: () => api<VersionDetail>(`/v1/documents/${encodeURIComponent(id)}/versions/${versionNo}`),
    enabled: versionNo !== null,
    placeholderData: (previous) => (previous?.version_no === versionNo ? previous : undefined),
  });
}

export function useHealth() {
  return useQuery({
    queryKey: keys.health,
    queryFn: () => api<HealthData>('/v1/health'),
    refetchInterval: 10_000,
    retry: false,
  });
}

export function useReview(documentId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ valueId, body }: { valueId: string; body: ReviewValueBody }) =>
      postJson<ValueView>(`/v1/values/${valueId}/review`, body),
    // Success or conflict: the server has newer truth either way.
    onSettled: () => client.invalidateQueries({ queryKey: keys.document(documentId) }),
  });
}

export function useRetry() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (documentId: string) => postJson<RetryResult>(`/v1/documents/${encodeURIComponent(documentId)}/retry`, {}),
    onSettled: () => client.invalidateQueries({ queryKey: keys.documents }),
  });
}

export type UploadInput =
  | { kind: 'document'; file: File; type: DocumentType; title: string }
  | { kind: 'version'; file: File; documentId: string };

export function useUpload() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (input: UploadInput) => {
      const form = new FormData();
      if (input.kind === 'document') {
        form.set('type', input.type);
        if (input.title.trim()) form.set('title', input.title.trim());
        form.set('file', input.file);
        return postForm<UploadResult>('/v1/documents', form);
      }
      form.set('file', input.file);
      return postForm<UploadResult>(`/v1/documents/${encodeURIComponent(input.documentId)}/versions`, form);
    },
    onSuccess: () => client.invalidateQueries({ queryKey: keys.documents }),
  });
}
