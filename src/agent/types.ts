import type { CartView } from '@/services/cart';
import type { placeOrder, trackOrder } from '@/services/orders';

export type Cart = CartView;
export type Order = Awaited<ReturnType<typeof trackOrder>>;
export type Placed = Awaited<ReturnType<typeof placeOrder>>;

/** What the page shows above the confirm button. The confirmation id stays on the server; "key" only identifies the card. */
export interface Preview {
  key: string; items: Cart['items']; restaurant: string; total: number; address: string; eta_minutes: number | null;
  warnings: Cart['warnings']; expires_at: string; second: boolean; reason?: string;
}
export interface Alert { kind: 'allergen' | 'untracked'; allergens: string[]; message: string }
export interface Step { tool: string; label: string; ok: boolean }

/** Sent to the browser one per line as they happen. */
export type GenieEvent =
  | { type: 'text'; delta: string }
  | { type: 'text_reset' }
  | { type: 'working'; label: string }
  | { type: 'step'; step: Step }
  | { type: 'alert'; alert: Alert }
  | { type: 'preview'; preview: Preview }
  | { type: 'order'; order: Order }
  | { type: 'cart'; cart: Cart }
  | { type: 'done'; stats: Stats }
  | { type: 'error'; message: string };

export interface Stats { model: string | null; tool_calls: number; input_tokens: number; output_tokens: number; ms: number }
export interface MessageData { steps?: Step[]; alerts?: Alert[]; preview?: Preview; order?: Order; seen?: string[]; stats?: Stats }
