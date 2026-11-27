import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import { createTestApp } from './setup/test-app.js';

describe('GET /health (e2e, needs Postgres + Redis)', () => {
  let app: NestExpressApplication;

  beforeAll(async () => {
    app = await createTestApp();
  });
  afterAll(() => app?.close());

  it('returns the team envelope with dependency statuses', async () => {
    const res = await request(app.getHttpServer()).get('/health').expect(200);
    expect(res.body).toEqual({ status: 200, message: 'Healthy', data: { postgres: 'up', redis: 'up', storage: 'up' } });
  });

  it('formats unknown routes with the error envelope', async () => {
    const res = await request(app.getHttpServer()).get('/nope').expect(404);
    expect(res.body).toMatchObject({ status: 404, message: 'error', data: null });
    expect(res.body.errors).toHaveLength(1);
  });
});
