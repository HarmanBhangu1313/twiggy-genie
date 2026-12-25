const MINUTE = 60_000;

/** Longest prep time plus travel: straight-line distance x 1.3 for real roads, at 25 km/h. */
export function etaMinutes(prepMinutes: number, from: { lat: number; lng: number }, to: { lat: number; lng: number }): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(to.lat - from.lat) / 2) ** 2
    + Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(rad(to.lng - from.lng) / 2) ** 2;
  const km = 2 * 6371 * Math.asin(Math.sqrt(h));
  return Math.ceil(prepMinutes + ((km * 1.3) / 25) * 60);
}

/** Listed hours are shown, not enforced: the dataset's is_open flag decides who can take orders. */
export function hoursNotice(openHours: string, now: Date): string | null {
  const [open, close] = openHours.split('-').map((t) => { const [h, m] = t.split(':').map(Number); return h! * 60 + m!; }) as [number, number];
  const ist = new Date(now.getTime() + 330 * MINUTE);
  const minute = ist.getUTCHours() * 60 + ist.getUTCMinutes();
  const inside = open < close ? minute >= open && minute < close : minute >= open || minute < close;
  return inside ? null : `Outside listed hours: opens at ${openHours.split('-')[0]}.`;
}

export type OrderStatus = 'PLACED' | 'ACCEPTED' | 'PREPARING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED';

// A sped-up delivery. Status is worked out from the clock, so there is no background job to fail.
export const STAGES: { status: OrderStatus; afterMinutes: number }[] = [
  { status: 'PLACED', afterMinutes: 0 },
  { status: 'ACCEPTED', afterMinutes: 1 },
  { status: 'PREPARING', afterMinutes: 3 },
  { status: 'OUT_FOR_DELIVERY', afterMinutes: 5 },
  { status: 'DELIVERED', afterMinutes: 7 },
];

export function orderStatus(placedAt: Date, cancelledAt: Date | null, now: Date): OrderStatus {
  if (cancelledAt) return 'CANCELLED';
  const age = now.getTime() - placedAt.getTime();
  return STAGES.findLast((stage) => age >= stage.afterMinutes * MINUTE)?.status ?? 'PLACED';
}

export const canCancel = (status: OrderStatus) => status === 'PLACED' || status === 'ACCEPTED';
export const addMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * MINUTE);
