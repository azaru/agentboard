import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Pool } from 'pg';
import {
  adapterProviderSummaries,
  adaptersWithCapability,
} from '../../adapters/registry.js';
import { createAdapterWebhookRuntime } from '../../adapters/webhookRuntime.js';

type AuthPreHandlerFactory = (
  routeKey: string,
  allowQueryToken?: boolean
) => (req: FastifyRequest, reply: FastifyReply) => Promise<unknown>;

export async function registerAdapterRoutes(
  app: FastifyInstance,
  input: {
    pool: Pool;
    auth: AuthPreHandlerFactory;
  }
): Promise<void> {
  const { pool, auth } = input;

  app.get('/v1/adapter-providers', { preHandler: auth('adapter-providers:list') }, async () =>
    adapterProviderSummaries()
  );

  for (const adapter of adaptersWithCapability('webhooks')) {
    const webhook = adapter.capabilities.webhooks;
    if (!webhook) continue;
    if (webhook.method !== 'POST') {
      throw new Error(`Unsupported webhook method ${webhook.method} for adapter ${adapter.provider}`);
    }
    app.post(webhook.path, async (request, reply) => {
      const response = await webhook.handle({
        request: {
          body: request.body,
          headers: request.headers as Record<string, string | string[] | undefined>,
          query: request.query as Record<string, string | string[] | undefined>,
        },
        runtime: createAdapterWebhookRuntime(pool),
      });
      return reply.code(response.status ?? 200).send(response.body);
    });
  }
}
