
import type { Env, Channel } from './types';

export async function sendMetaMessage(
  env: Env,
  channel: Channel,
  recipient: string,
  text: string
): Promise<void> {
  const version = env.META_GRAPH_VERSION || 'v23.0';

  if (channel === 'whatsapp') {
    if (!env.META_WHATSAPP_TOKEN || !env.META_PHONE_NUMBER_ID) {
      throw new Error('WhatsApp credentials are not configured');
    }

    const res = await fetch(
      `https://graph.facebook.com/${version}/${env.META_PHONE_NUMBER_ID}/messages`,
      {
        method: 'POST',
        headers: {
          authorization: `Bearer ${env.META_WHATSAPP_TOKEN}`,
          'content-type': 'application/json'
        },
        body: JSON.stringify({
          messaging_product: 'whatsapp',
          recipient_type: 'individual',
          to: recipient,
          type: 'text',
          text: { preview_url: false, body: text }
        })
      }
    );

    if (!res.ok) {
      const errorBody = await res.text();
      console.error('WhatsApp Graph API error:', res.status, errorBody);
      throw new Error(
        `WhatsApp send failed: ${res.status} - ${errorBody.slice(0, 1200)}`
      );
    }
    return;
  }

  if (!env.META_PAGE_ACCESS_TOKEN) {
    throw new Error('Facebook Page token is not configured');
  }

  const res = await fetch(
    `https://graph.facebook.com/${version}/me/messages?access_token=${encodeURIComponent(env.META_PAGE_ACCESS_TOKEN)}`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        recipient: { id: recipient },
        message: { text }
      })
    }
  );

  if (!res.ok) {
    const errorBody = await res.text();
    console.error('Facebook Graph API error:', res.status, errorBody);
    throw new Error(
      `Facebook send failed: ${res.status} - ${errorBody.slice(0, 1200)}`
    );
  }
}
