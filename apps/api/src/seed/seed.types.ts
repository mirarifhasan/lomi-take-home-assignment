/** One document in fixtures/documents.json. */
export interface ManifestEntry {
  id: string;
  type: string;
  title: string;
  versions: { version: number; file: string; note?: string }[];
}

export interface SeedResult {
  seeded: string[];
  skipped: string[];
}
