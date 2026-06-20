import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import Fastify from 'fastify';
import type { FastifyInstance } from 'fastify';
import {
  applyBoardConfig,
  createPool,
  createProjectIntegration,
  getProject,
  getTaskByExternal,
  listComments,
  migrate,
} from '@agentboard/core';
import type pg from 'pg';
import githubPrsAdapterPlugin, { computeSignature } from './index.js';

const DB_URL = process.env['DATABASE_URL'];

const BOARD_YAML = `
name: github-prs-test-board
initial_state: backlog
done_state: done

states:
  backlog:
    transitions: [in-progress, review, done]
  in-progress:
    transitions: [review, done, backlog]
  review:
    transitions: [done, in-progress]
  done: {}
`;

const TEST_REPOSITORY = 'acme/github-prs-adapter-test';
const SECOND_REPOSITORY = 'acme/github-prs-adapter-second';

describe.skipIf(!DB_URL)('github prs adapter integration', () => {
  let pool: pg.Pool;
  let app: FastifyInstance;
  let deliverySeq = 0;

  beforeAll(async () => {
    process.env['AGENTBOARD_CREDENTIALS_KEY'] = '0123456789abcdef0123456789abcdef';
    pool = createPool(DB_URL);
    await migrate(DB_URL);
  });

  afterAll(async () => {
    await app?.close();
    await pool.end();
  });

  beforeEach(async () => {
    await pool.query(`DELETE FROM processed_webhooks WHERE provider = 'github_prs'`);
    await pool.query(`DELETE FROM runs WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name = 'github-prs-test-board'
    )`);
    await pool.query(`DELETE FROM comments WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name = 'github-prs-test-board'
    )`);
    await pool.query(`DELETE FROM context_docs WHERE task_id IN (
      SELECT t.id FROM tasks t
      JOIN boards b ON b.id = t.board_id
      WHERE b.name = 'github-prs-test-board'
    )`);
    await pool.query(`DELETE FROM events WHERE board_id IN (
      SELECT id FROM boards WHERE name = 'github-prs-test-board'
    )`);
    await pool.query(`DELETE FROM tasks WHERE board_id IN (
      SELECT id FROM boards WHERE name = 'github-prs-test-board'
    )`);
    await pool.query(`DELETE FROM boards WHERE name = 'github-prs-test-board'`);
    await applyBoardConfig(pool, BOARD_YAML);

    const project = await getProject(pool, 'github-prs-test-board');
    await createProjectIntegration(pool, project!.id, {
      provider: 'github_prs',
      config: {
        repositories: [
          {
            repository: TEST_REPOSITORY,
            title: 'Checkout Service',
            url: `https://github.com/${TEST_REPOSITORY}`,
            description: 'PR stream for checkout service',
            stateMap: {
              opened: 'in-progress',
              reopened: 'in-progress',
              ready_for_review: 'review',
              merged: 'done',
              closed: 'done',
            },
          },
          {
            repository: SECOND_REPOSITORY,
            title: 'Second Service',
            url: `https://github.com/${SECOND_REPOSITORY}`,
            description: 'PR stream for second service',
            stateMap: {
              opened: 'review',
              merged: 'done',
              closed: 'done',
            },
          },
        ],
      },
      credentials: {
        token: 'github-token',
        webhookSecret: 'github-test-secret',
      },
    });

    if (app) await app.close();
    app = Fastify();
    await app.register(githubPrsAdapterPlugin, { pool });
    await app.ready();

    deliverySeq = 0;
  });

  function makeRequest(event: string, body: object, delivery?: string) {
    const payload = JSON.stringify(body);
    const deliveryId = delivery ?? `delivery-${++deliverySeq}`;
    return app.inject({
      method: 'POST',
      url: '/v1/webhooks/github/prs',
      headers: {
        'content-type': 'application/json',
        'x-github-event': event,
        'x-github-delivery': deliveryId,
        'x-hub-signature-256': computeSignature('github-test-secret', payload),
      },
      payload,
    });
  }

  function prBody(action: string, number = 7, merged = false) {
    return {
      action,
      repository: { full_name: TEST_REPOSITORY },
      pull_request: {
        number,
        title: 'Improve checkout',
        body: 'PR body',
        html_url: `https://github.com/${TEST_REPOSITORY}/pull/${number}`,
        merged,
      },
    };
  }

  function prBodyForRepository(repository: string, action: string, number = 7, merged = false) {
    return {
      action,
      repository: { full_name: repository },
      pull_request: {
        number,
        title: 'Improve checkout',
        body: 'PR body',
        html_url: `https://github.com/${repository}/pull/${number}`,
        merged,
      },
    };
  }

  it('rejects invalid signatures', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/v1/webhooks/github/prs',
      headers: {
        'content-type': 'application/json',
        'x-github-event': 'pull_request',
        'x-github-delivery': 'bad-signature',
        'x-hub-signature-256': 'sha256=bad',
      },
      payload: JSON.stringify(prBody('opened')),
    });

    expect(res.statusCode).toBe(401);
    expect(JSON.parse(res.body).error).toBe('invalid_signature');
  });

  it('deduplicates deliveries', async () => {
    const body = prBody('opened', 8);
    const first = await makeRequest('pull_request', body, 'same-delivery');
    expect(first.statusCode).toBe(200);

    const second = await makeRequest('pull_request', body, 'same-delivery');
    expect(second.statusCode).toBe(200);
    expect(JSON.parse(second.body).duplicate).toBe(true);
  });

  it('pull_request.opened creates a mirrored task', async () => {
    const res = await makeRequest('pull_request', prBody('opened'));
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.action).toBe('task_created');
    expect(json.state).toBe('in-progress');

    const task = await getTaskByExternal(pool, 'github_prs', `${TEST_REPOSITORY}#7`);
    expect(task).not.toBeNull();
    expect(task!.state).toBe('in-progress');
    expect(task!.title).toBe('PR #7: Improve checkout');
  });

  it('resolves multiple configured repositories on one integration', async () => {
    const res = await makeRequest('pull_request', prBodyForRepository(SECOND_REPOSITORY, 'opened', 12));
    expect(res.statusCode).toBe(200);
    const json = JSON.parse(res.body);
    expect(json.action).toBe('task_created');
    expect(json.state).toBe('review');

    const task = await getTaskByExternal(pool, 'github_prs', `${SECOND_REPOSITORY}#12`);
    expect(task).not.toBeNull();
    expect(task!.state).toBe('review');
  });

  it('ready_for_review and merged move the mirrored task', async () => {
    await makeRequest('pull_request', prBody('opened', 9));

    const review = await makeRequest('pull_request', prBody('ready_for_review', 9));
    expect(review.statusCode).toBe(200);
    expect(JSON.parse(review.body).action).toBe('task_moved');
    let task = await getTaskByExternal(pool, 'github_prs', `${TEST_REPOSITORY}#9`);
    expect(task!.state).toBe('review');

    const merged = await makeRequest('pull_request', prBody('closed', 9, true));
    expect(merged.statusCode).toBe(200);
    expect(JSON.parse(merged.body).state).toBe('done');
    task = await getTaskByExternal(pool, 'github_prs', `${TEST_REPOSITORY}#9`);
    expect(task!.state).toBe('done');
  });

  it('issue_comment on a PR adds a comment', async () => {
    await makeRequest('pull_request', prBody('opened', 10));

    const res = await makeRequest('issue_comment', {
      action: 'created',
      repository: { full_name: TEST_REPOSITORY },
      issue: { number: 10, pull_request: {} },
      comment: { id: 123, body: 'Looks good', user: { login: 'octocat' } },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).action).toBe('comment_added');
    const task = await getTaskByExternal(pool, 'github_prs', `${TEST_REPOSITORY}#10`);
    const comments = await listComments(pool, task!.key);
    expect(comments).toHaveLength(1);
    expect(comments[0]!.author).toBe('octocat');
  });

  it('pull_request_review_comment echo comments are skipped', async () => {
    await makeRequest('pull_request', prBody('opened', 11));

    const res = await makeRequest('pull_request_review_comment', {
      action: 'created',
      repository: { full_name: TEST_REPOSITORY },
      pull_request: { number: 11 },
      comment: { id: 124, body: '[agentboard] worker: done', user: { login: 'bot' } },
    });

    expect(res.statusCode).toBe(200);
    expect(JSON.parse(res.body).action).toBe('skipped');
  });
});
