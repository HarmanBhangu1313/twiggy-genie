'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { Cart, GenieEvent, MessageData, Order } from '@/agent/types';
import { api, messageOf, rupees, type Profile } from '../ui/client';
import { spokenReply } from '../ui/speech';
import { useVoice } from '../ui/useVoice';
import { AlertBox, CartPanel, OrderCard, PreviewCard, Steps } from './parts';

interface Message { id: string; role: 'user' | 'assistant'; text: string; data: MessageData; working?: string; problem?: string }
interface State { profile: Profile; cart: Cart; order: Order | null; messages: Message[] }

const SUGGESTIONS = ['Something spicy under 300, in 30 minutes', 'A light lunch', 'Kuch meetha 200 ke andar'];
const contents = (items: Cart['items']) => items.map((i) => `${i.dish_id}x${i.quantity}`).join();

function apply(m: Message, e: GenieEvent): Message {
  switch (e.type) {
    case 'text': return { ...m, text: m.text + e.delta, working: undefined };
    case 'text_reset': return { ...m, text: '' };
    case 'working': return { ...m, working: e.label };
    case 'step': return { ...m, working: undefined, data: { ...m.data, steps: [...(m.data.steps ?? []), e.step] } };
    case 'alert': return { ...m, data: { ...m.data, alerts: [...(m.data.alerts ?? []), e.alert] } };
    case 'preview': return { ...m, data: { ...m.data, preview: e.preview } };
    case 'order': return { ...m, data: { ...m.data, order: e.order } };
    case 'error': return { ...m, problem: e.message };
    default: return m;
  }
}

export default function Chat() {
  const [state, setState] = useState<State>();
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => { api<State>('state').then(setState, (e) => setProblem(messageOf(e))); }, []);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight }); }, [state?.messages]);

  const voice = useVoice({
    onWords: (text) => { input.current!.value = text; },
    onDone: (text) => { input.current!.value = ''; void send({ message: text.slice(0, 1000) }, true); },
  });

  const update = (id: string, change: (m: Message) => Message) => setState((s) => s && { ...s, messages: s.messages.map((m) => (m.id === id ? change(m) : m)) });

  /** A spoken message gets a spoken answer. A typed one stays silent. */
  async function send(body: { message?: string; confirm?: string }, aloud = false) {
    if (busy) return;
    voice.cancel(); voice.quiet();
    const id = `live-${Date.now()}`;
    setBusy(true); setCartOpen(false);
    setState((s) => s && { ...s, messages: [...s.messages, { id: `${id}-you`, role: 'user', text: body.message ?? 'Confirm order', data: {} }, { id, role: 'assistant', text: '', data: {}, working: 'Thinking' }] });
    try {
      const response = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      if (response.status === 401) { window.location.href = '/login'; return; }
      if (!response.ok || !response.body) throw new Error((await response.json().catch(() => null))?.error?.message ?? 'Something went wrong. Try again.');
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let rest = '';
      let finished = false;
      let said: Message = { id, role: 'assistant', text: '', data: {} };
      for (;;) {
        const { done, value } = await reader.read();
        rest += value ?? '';
        const lines = rest.split('\n');
        rest = lines.pop()!;
        for (const line of lines) {
          const event = JSON.parse(line) as GenieEvent;
          if (event.type === 'done' || event.type === 'error') finished = true;
          if (event.type === 'cart') setState((s) => s && { ...s, cart: event.cart });
          else { said = apply(said, event); update(id, (m) => apply(m, event)); }
        }
        if (done) break;
      }
      if (aloud) voice.speak(spokenReply({ text: said.text, alerts: said.data.alerts, preview: said.data.preview, problem: said.problem }));
      if (!finished) throw new Error('The connection dropped. Reload the page to see where things stand before trying again.');
    } catch (error) { update(id, (m) => ({ ...m, working: undefined, problem: messageOf(error) })); }
    update(id, (m) => ({ ...m, working: undefined }));
    setBusy(false);
    input.current?.focus({ preventScroll: true });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const text = input.current!.value.trim();
    if (!text || busy) return;
    input.current!.value = '';
    void send({ message: text });
  }
  async function newChat() {
    voice.cancel(); voice.quiet();
    if (state?.messages.length && !window.confirm('Start a new chat? This also empties your cart.')) return;
    try { const cart = await api<Cart>('new-chat', 'POST', {}); setState((s) => s && { ...s, cart, messages: [] }); setProblem(''); } catch (e) { setProblem(messageOf(e)); }
  }
  async function logOut() { await api('logout', 'POST', {}).catch(() => {}); window.location.href = '/'; }

  const messages = state?.messages ?? [];
  const lastCard = messages.findLast((m) => m.data.preview || m.data.order);
  const lastOrder = messages.findLast((m) => m.data.order)?.id;
  const active = (m: Message) => m === lastCard && !m.data.order && !!m.data.preview && !!state && contents(m.data.preview.items) === contents(state.cart.items) && new Date(m.data.preview.expires_at) > new Date();

  return (
    <div className="app">
      <header className="bar">
        <Link className="name" href="/">Genie</Link>
        <button type="button" className="link" disabled={busy || !state} onClick={newChat}>New chat</button>
        <Link className="link" href="/profile">Profile</Link>
        <button type="button" className="link wide" onClick={logOut}>Log out</button>
        {state && <button type="button" className="cart-toggle" aria-expanded={cartOpen} aria-controls="cart" onClick={() => setCartOpen(!cartOpen)}>{cartOpen ? 'Close cart' : `Cart ${rupees(state.cart.total)}`}</button>}
      </header>
      <div className="columns">
        <main className="talk">
          <div className="messages" ref={list}>
            {problem && <p className="problem" role="alert">{problem}</p>}
            {!state && !problem && <p className="welcome">Opening your chat</p>}
            {state && !messages.length && (
              <div className="welcome">
                <h1>What do you feel like eating?</h1>
                <p>Say it your way, in English or Hinglish. I already know your diet and allergies, and I order only after you say yes.</p>
                <div className="suggestions">{[...SUGGESTIONS, ...(state.order ? ['My usual'] : [])].map((s) => <button type="button" className="quiet" key={s} onClick={() => send({ message: s })}>{s}</button>)}</div>
              </div>
            )}
            {messages.map((m) => m.role === 'user'
              ? <div className="message user" key={m.id}><p>{m.text}</p></div>
              : (
                <div className="message" key={m.id}>
                  <Steps steps={m.data.steps ?? []} working={m.working} />
                  {m.data.alerts?.map((a) => <AlertBox key={a.message} alert={a} onSimilar={() => send({ message: `Show me similar dishes without ${a.allergens.map((x) => x.replace('_', ' ')).join(' or ')}` })} />)}
                  {m.text && <p className="reply">{m.text}</p>}
                  {m.data.preview && <PreviewCard preview={m.data.preview} active={active(m)} busy={busy} onConfirm={() => send({ confirm: m.data.preview!.key })} onEdit={() => input.current?.focus()} />}
                  {m.data.order && m.id === lastOrder && <OrderCard initial={state?.order?.order_id === m.data.order.order_id ? state.order : m.data.order} />}
                  {m.problem && <p className="problem" role="alert">{m.problem}</p>}
                </div>
              ))}
            <p className="visually-hidden" role="status">{busy ? 'Genie is working' : messages.at(-1)?.role === 'assistant' ? messages.at(-1)!.text : ''}</p>
          </div>
          <div className="composer">
            {voice.problem && <p className="problem" role="alert">{voice.problem}</p>}
            <form onSubmit={submit}>
              <label className="visually-hidden" htmlFor="message">Message to Genie</label>
              <input id="message" ref={input} maxLength={1000} autoComplete="off" placeholder={voice.listening ? 'Listening' : 'Two masala dosas under 700'} disabled={!state} />
              {voice.supported && (
                <button type="button" className={voice.listening ? 'mic on' : 'mic quiet'} disabled={busy || !state} aria-pressed={voice.listening} aria-label={voice.listening ? 'Stop listening' : 'Speak to Genie'} title={voice.listening ? 'Stop listening' : 'Speak to Genie'} onClick={voice.listen}>
                  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" /></svg>
                </button>
              )}
              <button disabled={busy || !state}>Send</button>
            </form>
          </div>
        </main>
        {state && <CartPanel cart={state.cart} open={cartOpen} busy={busy} onChange={(cart) => setState((s) => s && { ...s, cart })} />}
      </div>
    </div>
  );
}
