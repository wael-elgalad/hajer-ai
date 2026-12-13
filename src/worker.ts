import type { Env, Channel } from './types';
import { createReply, testGemini } from './ai';
import { createSession, verifyMetaSignature, verifySession } from './security';
import { sendMetaMessage } from './meta';

type QueueEvent = {
  id: string;
  channel: Channel;
  kind: 'message' | 'comment';
  senderId: string;
  text: string;
  externalId?: string;
  recipientId?: string;
  pageId?: string;
  postId?: string;
  parentCommentId?: string;
  commenterName?: string;
  raw?: unknown;
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store'
    }
  });

const id = () => crypto.randomUUID();

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: ExecutionContext
  ): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname.startsWith('/webhooks/')) {
      return handleWebhook(request, env);
    }

    if (url.pathname.startsWith('/api/')) {
      return handleApi(request, env);
    }

    return env.ASSETS.fetch(request);
  },

  async queue(
    batch: MessageBatch<QueueEvent>,
    env: Env
  ): Promise<void> {
    for (const message of batch.messages) {
      const event = message.body;

      try {
        await processEvent(event, env);
        message.ack();
      } catch (error) {
        console.error('Queue event failed', event.id, error);
        message.retry();
      }
    }
  }
};

async function handleWebhook(
  request: Request,
  env: Env
): Promise<Response> {
  const url = new URL(request.url);

  if (request.method === 'GET') {
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token');
    const challenge = url.searchParams.get('hub.challenge');

    if (
      mode === 'subscribe' &&
      token &&
      env.META_VERIFY_TOKEN &&
      token === env.META_VERIFY_TOKEN &&
      challenge
    ) {
      return new Response(challenge);
    }

    return new Response('Forbidden', { status: 403 });
  }

  if (request.method !== 'POST') {
    return new Response('Method Not Allowed', { status: 405 });
  }
