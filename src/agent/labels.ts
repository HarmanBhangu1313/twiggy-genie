import type { Step } from './types';

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const WORKING: Record<string, string> = {
  search_restaurants: 'Searching restaurants', get_menu: 'Reading the menu', add_to_cart: 'Adding to your cart', view_cart: 'Checking your cart',
  update_cart_item: 'Changing the quantity', replace_cart_item: 'Swapping the dish', clear_cart: 'Emptying your cart', preview_order: 'Preparing your preview',
  place_order: 'Placing your order', track_order: 'Checking your order', cancel_order: 'Cancelling your order',
};

/** One readable line per tool call, for the trace under each reply. */
export function describeStep(tool: string, args: Record<string, unknown>, result: any): Step {
  if (!result?.ok) return { tool, ok: false, label: result?.error?.message ?? 'That did not work.' };
  const done = (label: string): Step => ({ tool, ok: true, label });
  switch (tool) {
    case 'search_restaurants': {
      const what = args.query ? `“${args.query}”` : args.cuisine ? `${args.cuisine} food` : 'dishes';
      const filters = [args.max_price && `under ₹${args.max_price}`, args.min_spice && 'spicy', args.max_eta_minutes && `within ${args.max_eta_minutes} min`].filter(Boolean).join(', ');
      return done(`Searched for ${what}${filters ? ` ${filters}` : ''}: ${result.exact_match ? plural(result.total_restaurants, 'restaurant') : 'no exact match'}`);
    }
    case 'get_menu': return done(`Read the menu of ${result.restaurant.name}`);
    case 'add_to_cart': return done(`Added ${result.items.find((i: any) => i.dish_id === String(args.dish_id).toUpperCase())?.name ?? 'a dish'}`);
    case 'update_cart_item': return done(args.quantity === 0 ? 'Removed a dish' : `Set the quantity to ${args.quantity}`);
    case 'replace_cart_item': return done(`Swapped in ${result.items.find((i: any) => i.dish_id === String(args.new_dish_id).toUpperCase())?.name ?? 'a dish'}`);
    case 'clear_cart': return done('Emptied the cart');
    case 'view_cart': return done('Checked the cart');
    case 'preview_order': return done(`Checked everything again: ₹${result.total}`);
    case 'place_order': return done(result.order_placed ? 'Order placed' : 'A second confirmation is needed');
    case 'track_order': return done(`Order status: ${String(result.status).toLowerCase().replaceAll('_', ' ')}`);
    case 'cancel_order': return done('Order cancelled');
    default: return done(tool);
  }
}
