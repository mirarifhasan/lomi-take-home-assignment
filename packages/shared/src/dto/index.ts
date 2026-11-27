// Server-side entry point (Nest apps only): class-validator DTOs.
// The web app imports `@lomi/shared` (types/constants) and never this entry.
// class-transformer's @Type() reads Reflect metadata at decoration time, so load the polyfill here
// (first) — the entry then works in any consumer: Nest apps, tests, scripts.
import 'reflect-metadata';

export * from './jobs.dto.js';
export * from './field-values.dto.js';
export * from './callbacks.dto.js';
export * from './validate.js';
