import type { Channel } from './types';

const id = () => crypto.randomUUID();

export const MEDIA_REPLY =
  'وصلنا مرفقك ❤️ المساعد الآلي لا يستطيع قراءته حالياً. من فضلك اكتب لنا طلبك كتابةً.';

const MEDIA_LABELS: Record<string, string> = {
  image: '[صورة]',
  audio: '[رسالة صوتية]',
  video: '[فيديو]',
  document: '[ملف]',
  file: '[ملف]',
  location: '[موقع]',
  contacts: '[جهة اتصال]'
};

export type QueueEvent = {
  media?: boolean;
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
  commentCreatedAt?: string;
  raw?: unknown;
};

export function normalizeMetaEvents(body: any): QueueEvent[] {
  const out: QueueEvent[] = [];

  if (body.object === 'whatsapp_business_account') {
    for (const entry of body.entry || []) {
      for (const change of entry.changes || []) {
        for (const msg of change.value?.messages || []) {
          const text =
            msg.text?.body ||
            msg.button?.text ||
            msg.interactive?.button_reply?.title ||
            msg.interactive?.list_reply?.title;

          if (text) {
            out.push({
              id: id(),
              channel: 'whatsapp',
              kind: 'message',
              senderId: msg.from,
              text,
              externalId: msg.id,
              raw: msg
            });
          } else if (MEDIA_LABELS[msg.type]) {
            const caption = msg[msg.type]?.caption;

            out.push({
              id: id(),
              channel: 'whatsapp',
              kind: 'message',
              senderId: msg.from,
              text: caption
                ? `${MEDIA_LABELS[msg.type]} ${caption}`
                : MEDIA_LABELS[msg.type],
              media: true,
              externalId: msg.id,
              raw: msg
            });
          }
        }
      }
    }
  }

  if (body.object === 'page') {
    for (const entry of body.entry || []) {
      for (const m of entry.messaging || []) {
        if (m.message && !m.message.is_echo && m.message.text) {
          out.push({
            id: id(),
            channel: 'messenger',
            kind: 'message',
            senderId: m.sender?.id,
            text: m.message.text,
            externalId: m.message.mid,
            raw: m
          });
        }

        const attachment = m.message?.attachments?.[0];

        // الملصقات (مثل الإعجاب) لا تحتاج رداً
        if (
          attachment &&
          !m.message.is_echo &&
          !m.message.text &&
          !m.message.sticker_id &&
          !attachment.payload?.sticker_id
        ) {
          out.push({
            id: id(),
            channel: 'messenger',
            kind: 'message',
            senderId: m.sender?.id,
            text: MEDIA_LABELS[attachment.type] || '[مرفق]',
            media: true,
            externalId: m.message.mid,
            raw: m
          });
        }

        if (m.postback?.title) {
          out.push({
            id: id(),
            channel: 'messenger',
            kind: 'message',
            senderId: m.sender?.id,
            text: m.postback.title,
            externalId: m.timestamp
              ? `postback-${m.timestamp}`
              : undefined,
            raw: m
          });
        }
      }

      for (const change of entry.changes || []) {
        if (
          change.field === 'feed' &&
          change.value?.item === 'comment' &&
          change.value?.verb === 'add' &&
          change.value?.message &&
          // تجاهل تعليقات الصفحة نفسها حتى لا يرد البوت على ردوده
          String(change.value.from?.id) !== String(entry.id)
        ) {
          out.push({
            id: id(),
            channel: 'facebook',
            kind: 'comment',
            senderId:
              change.value.from?.id ||
              `comment-${change.value.comment_id || id()}`,
            text: change.value.message,
            externalId: change.value.comment_id,
            recipientId: change.value.comment_id,
            pageId: entry.id,
            postId: change.value.post_id || change.value.post?.id,
            parentCommentId: change.value.parent_id || change.value.parent_comment_id,
            commenterName: change.value.from?.name,
            commentCreatedAt: change.value.created_time
              ? new Date(Number(change.value.created_time) * 1000).toISOString()
              : undefined,
            raw: change.value
          });
        }
      }
    }
  }

  return out.filter(e => e.text && (e.kind === 'comment' || e.senderId));
}
