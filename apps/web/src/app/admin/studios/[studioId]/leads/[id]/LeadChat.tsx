'use client';

// This lead's chat, docked on the right of their page. Only conversations linked to this lead are shown; the message list
// and the message box are the inbox's own, so sending behaves the same in both places.

import { ExternalLink, MessageCircle, X } from 'lucide-react';
import Link from 'next/link';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { Button, buttonClass } from '@/components/ui/Button';
import { IconButton } from '@/components/ui/IconButton';
import { Select } from '@/components/ui/Select';
import { ApiError, api } from '@/lib/api';
import { cn } from '@/lib/cn';
import type { ChannelAccount, ChannelKind, Studio } from '@/lib/types';
import { Composer, EMPTY_DRAFT, type Draft } from '../../inbox/Composer';
import { channelOptionLabel } from '../../inbox/logic';
import type { InboxConversation } from '../../inbox/model';
import { Thread } from '../../inbox/Thread';
import { useInboxStream } from '../../inbox/useInboxStream';
import { useThread } from '../../inbox/useThread';
import { useTools } from '../../inbox/useTools';

interface Props {
  studioId: string;
  lead: { id: string; name: string; phone: string };
  studio?: Studio;
  me: { id: string; name: string };
}

const Toggle = createContext<{ open: boolean; toggle: () => void }>({ open: false, toggle: () => undefined });

export function ChatToggle() {
  const { open, toggle } = useContext(Toggle);
  return (
    <Button variant={open ? 'secondary' : 'primary'} size="md" onClick={toggle} aria-expanded={open}>
      <span className="inline-flex items-center gap-2 whitespace-nowrap"><MessageCircle className="h-4 w-4" /> Chat</span>
    </Button>
  );
}

export function LeadChat({ children, ...props }: Props & { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <Toggle.Provider value={{ open, toggle: () => setOpen((o) => !o) }}>
      {/* The page makes room for the panel on wide screens, so the lead's details stay readable beside the chat. */}
      <div data-chat={open ? 'open' : 'closed'} className={cn('group', open && 'xl:pr-[max(340px,25vw)]')}>{children}</div>
      {open && <ChatPanel {...props} onClose={() => setOpen(false)} />}
    </Toggle.Provider>
  );
}

function ChatPanel({ studioId, lead, studio, me, onClose }: Props & { onClose: () => void }) {
  const base = `/api/v1/studios/${studioId}/messaging`;
  const [chats, setChats] = useState<InboxConversation[] | null>(null);
  const [kinds, setKinds] = useState<ChannelKind[]>([]);
  const [picked, setPicked] = useState('');
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);

  const load = useCallback(async () => {
    setError('');
    try {
      const res = await api<{ conversations?: InboxConversation[] }>(`${base}/conversations?leadId=${lead.id}&limit=20`, { cache: 'no-store' });
      // Checked again here so another person's chat can never appear, even against an API without the leadId filter.
      setChats((res.conversations ?? []).filter((c) => c.leadId === lead.id));
    } catch (e) {
      setError(e instanceof ApiError && e.status === 403 ? 'You don’t have access to messages.' : 'Couldn’t load this chat.');
    }
  }, [base, lead.id]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    api<{ channels?: ChannelAccount[] }>(`${base}/channels`)
      .then((r) => setKinds((r.channels ?? []).filter((c) => c.status === 'active').map((c) => c.kind)))
      .catch(() => undefined);
  }, [base]);

  const conv = chats?.find((c) => c.id === picked) ?? chats?.[0];
  const openId = conv?.id ?? '';
  const thread = useThread(studioId, openId, { meId: me.id, onRead: () => undefined, onSent: () => undefined });
  const tools = useTools({ studioId, tab: 'conversations', refreshConversations: load });
  useInboxStream(studioId,
    (e) => { if (e.conversationId === openId) void thread.mergeLatest(); else void load(); },
    () => { void load(); void thread.mergeLatest(); });
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const onDraft = useCallback((id: string, change: (d: Draft) => Draft) => setDrafts((all) => ({ ...all, [id]: change(all[id] ?? EMPTY_DRAFT) })), []);

  // A first message can only be started from a phone number, on a connected WhatsApp or SMS channel.
  const digits = lead.phone.replace(/\D/g, '');
  const startKind = (['whatsapp_web', 'whatsapp_meta', 'sms'] as ChannelKind[]).find((k) => kinds.includes(k));

  async function start() {
    if (!startKind) return;
    setStarting(true);
    setError('');
    try {
      await api(`${base}/conversations`, { method: 'POST', json: { channelKind: startKind, contactValue: digits, displayName: lead.name, leadId: lead.id } });
      await load();
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Couldn’t start the chat.');
    } finally {
      setStarting(false);
    }
  }

  const inbox = `/admin/studios/${studioId}/inbox${openId ? `?conversationId=${openId}` : ''}`;

  return (
    <aside aria-label={`Chat with ${lead.name}`} className="fixed inset-y-0 right-0 z-40 flex w-full flex-col border-l border-[var(--border-default)] bg-[#FAF8F5] shadow-card-hover sm:w-[max(340px,25vw)]">
      <header className="flex shrink-0 items-center gap-2 border-b border-[var(--border-default)] bg-white px-3 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="truncate text-[15px] font-medium text-site-ink">{lead.name}</p>
          <p className="truncate text-[13px] text-site-ink/60">{lead.phone}</p>
        </div>
        <Link href={inbox} className={buttonClass('secondary', 'sm')}><ExternalLink className="h-3.5 w-3.5" /> Open in Inbox</Link>
        <IconButton label="Close chat" onClick={onClose}><X /></IconButton>
      </header>
      {chats && chats.length > 1 && (
        <div className="shrink-0 border-b border-[var(--border-default)] bg-white px-3 py-2">
          <Select aria-label="Channel" value={openId} onChange={(e) => setPicked(e.target.value)}>
            {chats.map((c) => <option key={c.id} value={c.id}>{channelOptionLabel(c.channelKind, chats.map((x) => x.channelKind))}</option>)}
          </Select>
        </div>
      )}
      {error && <p role="alert" className="shrink-0 px-3 py-2 text-[13px] text-red-600">{error} <button type="button" className="underline" onClick={() => void load()}>Try again</button></p>}
      {conv ? (
        <>
          <Thread conv={conv} thread={thread} users={[]} me={me} />
          <Composer studioId={studioId} conv={conv} draft={drafts[conv.id] ?? EMPTY_DRAFT} onDraft={onDraft}
            onSend={(id, body, attachments) => void thread.send(id, body, attachments)}
            templates={tools.templates} links={tools.triggerLinks} studio={studio} />
        </>
      ) : !error && (
        <div className="grid flex-1 place-items-center px-6 text-center">
          {chats === null ? (
            <span role="status" aria-label="Loading the chat" className="h-5 w-5 animate-spin rounded-full border-2 border-site-ink/15 border-t-site-ink motion-reduce:animate-none" />
          ) : (
            <div>
              <p className="text-[14px] text-site-ink/70">No messages with {lead.name} yet.</p>
              {digits.length >= 8 && startKind
                ? <Button size="sm" className="mt-3" loading={starting} onClick={() => void start()}>Start chat</Button>
                : <p className="mt-2 text-[13px] text-site-ink/55">{digits.length >= 8 ? 'Connect WhatsApp or SMS in Channels to start one.' : 'Add a phone number to this lead to start one.'}</p>}
            </div>
          )}
        </div>
      )}
    </aside>
  );
}
