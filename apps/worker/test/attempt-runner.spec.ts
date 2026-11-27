import { type Job, UnrecoverableError } from 'bullmq';
import { StageError, StaleAttemptError } from '../src/common/errors/stage.errors.js';
import type { InternalApiClient } from '../src/common/http-clients/internal-api/internal-api.client.js';
import { AttemptRunnerService } from '../src/attempts/services/attempt-runner.service.js';

/** A job on its `attemptsMade + 1`-th try out of `attempts`. */
const jobOnTry = (tryNo: number, attempts = 3) => ({ attemptsMade: tryNo - 1, opts: { attempts } }) as Job;

describe('AttemptRunnerService (stage lifecycle)', () => {
  let api: { start: ReturnType<typeof vi.fn>; fail: ReturnType<typeof vi.fn> };
  let runner: AttemptRunnerService;

  beforeEach(() => {
    api = { start: vi.fn().mockResolvedValue({ proceed: true }), fail: vi.fn().mockResolvedValue(undefined) };
    runner = new AttemptRunnerService(api as unknown as InternalApiClient);
  });

  it('stops quietly when the API says the attempt is no longer current (409)', async () => {
    const work = vi.fn().mockRejectedValue(new StaleAttemptError('complete/llm: superseded'));

    await expect(runner.run(jobOnTry(1), 'a1', work)).resolves.toBeUndefined(); // job completes, no retry
    expect(api.fail).not.toHaveBeenCalled();
  });

  it('reports a retryable failure as non-final and rethrows so BullMQ retries the stage', async () => {
    const error = new StageError('llm_unavailable', 'Anthropic API 529', true);

    await expect(runner.run(jobOnTry(1), 'a1', () => Promise.reject(error))).rejects.toBe(error);
    expect(api.start).toHaveBeenCalledWith('a1', 1);
    expect(api.fail).toHaveBeenCalledWith('a1', expect.objectContaining({ retryable: true, final: false }));
  });

  it('makes the last try, or a permanent failure, final and unrecoverable (visible, retryable later)', async () => {
    const transient = new StageError('llm_unavailable', 'Anthropic API 529', true);
    await expect(runner.run(jobOnTry(3), 'a1', () => Promise.reject(transient))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(api.fail).toHaveBeenLastCalledWith('a1', expect.objectContaining({ final: true }));

    const permanent = new StageError('llm_refused', 'declined', false, { response: { id: 'msg_1' } });
    await expect(runner.run(jobOnTry(1), 'a2', () => Promise.reject(permanent))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(api.fail).toHaveBeenLastCalledWith('a2', {
      error: { code: 'llm_refused', message: 'declined' },
      retryable: false,
      final: true,
      response: { id: 'msg_1' },
    });
  });
});
