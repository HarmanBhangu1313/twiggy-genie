'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import type { Alert, Cart, Order, Preview, Step } from '@/agent/types';
import { api, messageOf, rupees } from '../ui/client';

export const Steps = ({ steps, working }: { steps: Step[]; working?: string }) => (steps.length || working ? (
  <ul className="steps" aria-label="What Genie did">
    {steps.map((s, i) => <li key={i} className={s.ok ? '' : 'failed'}>{s.label}</li>)}
    {working && <li className="working">{working}</li>}
  </ul>
) : null);

export function AlertBox({ alert, onSimilar }: { alert: Alert; onSimilar?: () => void }) {
  return (
    <div className="alert" role="alert">
      <strong>{alert.kind === 'allergen' ? `Allergy warning: ${alert.allergens.map((a) => a.replace('_', ' ')).join(', ')}` : 'We cannot check this allergy'}</strong>
      <p>{alert.message.replace(/^Allergy warning: r/, 'R')}</p>
      <div className="actions">
        {alert.kind === 'allergen' && onSimilar && <button type="button" onClick={onSimilar}>Show similar dishes</button>}
        <Link className="button" href="/profile">Edit my allergies</Link>
      </div>
    </div>
  );
}

const Warnings = ({ warnings }: { warnings: Cart['warnings'] }) => warnings.map((w) => <p key={w.message} className={w.severity === 'danger' ? 'danger-line' : 'notice'}>{w.message}</p>);
const Lines = ({ items }: { items: Cart['items'] }) => <ul className="rows">{items.map((i) => <li key={i.dish_id}><span>{i.quantity} × {i.name}</span><span>{rupees(i.line_total)}</span></li>)}</ul>;

export function PreviewCard({ preview, active, busy, onConfirm, onEdit }: { preview: Preview; active: boolean; busy: boolean; onConfirm: () => void; onEdit: () => void }) {
  return (
    <section className={`card${active ? '' : ' old'}`} aria-label="Order preview">
      <h2>{preview.second ? 'Confirm once more' : 'Your order preview'}</h2>
      {preview.reason && <p className="notice">{preview.reason}.</p>}
      <p className="meta">From {preview.restaurant}</p>
      <Lines items={preview.items} />
      <p className="total"><span>Total</span><span>{rupees(preview.total)}</span></p>
      <p className="meta">About {preview.eta_minutes} minutes to {preview.address}</p>
      <Warnings warnings={preview.warnings} />
      {active
        ? <div className="actions"><button type="button" disabled={busy} onClick={onConfirm}>Confirm order</button><button type="button" className="no" disabled={busy} onClick={onEdit}>Change something</button></div>
        : <p className="meta">This preview is no longer active.</p>}
    </section>
  );
}

const STAGES = [['PLACED', 'Placed'], ['ACCEPTED', 'Accepted'], ['PREPARING', 'Preparing'], ['OUT_FOR_DELIVERY', 'On the way'], ['DELIVERED', 'Delivered']] as const;
const finished = (o: Order) => o.status === 'DELIVERED' || o.status === 'CANCELLED';

/** Checks the order every few seconds until it is delivered or cancelled. */
export function OrderCard({ initial }: { initial: Order }) {
  const [order, setOrder] = useState(initial);
  const [problem, setProblem] = useState('');
  useEffect(() => { setOrder(initial); }, [initial]);
  useEffect(() => {
    if (finished(order)) return;
    const timer = setInterval(async () => {
      if (document.hidden) return;
      const { order: latest } = await api<{ order: Order | null }>('order').catch(() => ({ order: null }));
      if (latest?.order_id === order.order_id) setOrder(latest);
    }, 8_000);
    return () => clearInterval(timer);
  }, [order]);
  const reached = STAGES.findIndex(([id]) => id === order.status);
  async function cancel() {
    if (!window.confirm('Cancel this order?')) return;
    try { setOrder((await api<{ order: Order }>('order', 'DELETE', { order_id: order.order_id })).order); setProblem(''); } catch (error) { setProblem(messageOf(error)); }
  }
  return (
    <section className="card" aria-label="Order status" aria-live="polite">
      <h2>{order.status === 'CANCELLED' ? 'Order cancelled' : order.status === 'DELIVERED' ? 'Order delivered' : order.status === 'OUT_FOR_DELIVERY' ? 'Your order is on its way' : 'Your order is placed'}</h2>
      <p className="meta">{order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')} from {order.restaurant.name}, {rupees(order.total)}</p>
      {order.status !== 'CANCELLED' && <ol className="track">{STAGES.map(([id, name], i) => <li key={id} className={i <= reached ? 'done' : ''}>{name}</li>)}</ol>}
      {problem && <p className="problem">{problem}</p>}
      {order.can_cancel && <div className="actions"><button type="button" className="no" onClick={cancel}>Cancel order</button></div>}
    </section>
  );
}

export function CartPanel({ cart, open, busy, onChange }: { cart: Cart; open: boolean; busy: boolean; onChange: (cart: Cart) => void }) {
  const [problem, setProblem] = useState('');
  const [saving, setSaving] = useState(false);
  async function send(body: object) {
    setSaving(true); setProblem('');
    try { onChange(await api<Cart>('cart', 'POST', body)); } catch (error) { setProblem(messageOf(error)); }
    setSaving(false);
  }
  const limits = [...cart.limits.exclude_allergens.map((a) => `no ${a.replace('_', ' ')}`), cart.limits.max_total && `up to ${rupees(cart.limits.max_total)}`, cart.limits.max_eta_minutes && `within ${cart.limits.max_eta_minutes} minutes`].filter(Boolean);
  const off = busy || saving;
  return (
    <aside className={`panel${open ? ' open' : ''}`} id="cart" aria-label="Your cart">
      <h2>Your cart</h2>
      {!cart.items.length && <p className="meta">Nothing here yet. Tell Genie what you feel like eating.</p>}
      {cart.restaurant && <p className="meta">From {cart.restaurant.name}</p>}
      {cart.items.map((i) => (
        <div className="item" key={i.dish_id}>
          <strong>{i.name}</strong>
          <div className="amount">
            <span className="stepper">
              <button type="button" className="quiet" disabled={off} aria-label={`One less ${i.name}`} onClick={() => send({ dish_id: i.dish_id, quantity: i.quantity - 1 })}>−</button>
              <b>{i.quantity}</b>
              <button type="button" className="quiet" disabled={off} aria-label={`One more ${i.name}`} onClick={() => send({ dish_id: i.dish_id, quantity: i.quantity + 1 })}>+</button>
            </span>
            <span>{rupees(i.line_total)}</span>
          </div>
          <span className="meta">{i.listed_allergens.length ? `Lists ${i.listed_allergens.map((a) => a.replace('_', ' ')).join(', ')}` : 'No allergens listed'}</span>
        </div>
      ))}
      {cart.items.length > 0 && <><p className="total" style={{ border: 0, padding: 0 }}><span>Total</span><span>{rupees(cart.total)}</span></p><p className="meta">About {cart.eta_minutes} minutes</p></>}
      <Warnings warnings={cart.warnings} />
      {limits.length > 0 && <div><p className="notice">For this order: {limits.join(', ')}</p><button type="button" className="link" disabled={off} onClick={() => send({ action: 'remove_limits' })}>Remove these limits</button></div>}
      {problem && <p className="problem" role="alert">{problem}</p>}
    </aside>
  );
}
