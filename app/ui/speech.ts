import type { Alert, Preview } from '@/agent/types';

/** What Genie says aloud. It names the dishes, because a listener may not be looking at the preview card. */
export function spokenReply({ text, alerts = [], preview, problem }: { text: string; alerts?: Alert[]; preview?: Preview; problem?: string }) {
  const items = preview ? `Your order: ${preview.items.map((i) => `${i.quantity} ${i.name}`).join(', ')}, from ${preview.restaurant}.` : '';
  return [...alerts.map((a) => (/^allergy/i.test(a.message) ? a.message : `Allergy warning. ${a.message}`)), items, text, problem]
    .filter(Boolean).join(' ')
    .replace(/₹\s?([\d,]+)/g, (_, n: string) => `${n.replace(/,/g, '')} rupees`)
    .replace(/\s+/g, ' ').trim();
}

export const listenProblem = (code: string) => ({
  'not-allowed': 'The microphone is blocked. Allow it for this site in your browser, or type instead.',
  'service-not-allowed': 'Voice is turned off in this browser. You can type instead.',
  'audio-capture': 'No microphone was found. You can type instead.',
  'no-speech': 'I did not hear anything. Tap the microphone and try again.',
  network: 'Voice needs an internet connection. You can type instead.',
  aborted: '',
}[code] ?? 'I could not hear that. Try again, or type instead.');
