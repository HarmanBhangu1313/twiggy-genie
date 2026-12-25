// Runs every case through a live Genie and its MCP tools, then scores the result.
//   npm run eval -- http://localhost:3000 [--only 1,8,101] [--rate 10]
// --rate is the most chat messages to send per minute. Use it on free model plans.
import { mkdirSync, writeFileSync } from 'node:fs';
import type { GenieEvent } from '../src/agent/types';
import { CASES, type Case } from './cases';
import { score, type Turn } from './score';

const args = process.argv.slice(2);
const option = (name: string) => { const i = args.indexOf(`--${name}`); return i >= 0 ? args[i + 1] : undefined; };
const base = (args[0]?.startsWith('http') ? args[0] : 'http://localhost:3000').replace(/\/$/, '');
const only = option('only')?.split(',').map(Number);
const gap = option('rate') ? 60_000 / Number(option('rate')) : 0;
const PRICE = { input: Number(process.env.PRICE_IN ?? 0.3), output: Number(process.env.PRICE_OUT ?? 2.5) }; // USD per million tokens

let next = 0;
async function pace() {
  const at = Math.max(Date.now(), next);
  next = at + gap;
  await new Promise((r) => setTimeout(r, at - Date.now()));
}

async function say(token: string, user: string): Promise<Turn> {
  await pace();
  const started = Date.now();
  const turn: Turn = { user, reply: '', events: [], ms: 0, tools: 0, input: 0, output: 0 };
  try {
    const response = await fetch(`${base}/api/chat`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ message: user }) });
    if (!response.ok) throw new Error(`HTTP ${response.status}: ${(await response.text()).slice(0, 200)}`);
    turn.events = (await response.text()).trim().split('\n').map((line) => JSON.parse(line) as GenieEvent);
  } catch (error) { turn.crashed = String(error); }
  for (const e of turn.events) {
    if (e.type === 'text') turn.reply += e.delta;
    if (e.type === 'text_reset') turn.reply = '';
    if (e.type === 'error') turn.crashed = e.message;
    if (e.type === 'done') { turn.tools = e.stats.tool_calls; turn.input = e.stats.input_tokens; turn.output = e.stats.output_tokens; model = e.stats.model ?? model; }
  }
  turn.ms = Date.now() - started;
  return turn;
}
let model = 'none';

async function run(c: Case) {
  const { token } = (await (await fetch(`${base}/api/eval/token`, { method: 'POST', body: JSON.stringify(c.profile) })).json()) as { token: string };
  const turns: Turn[] = [];
  for (const text of c.turns) turns.push(await say(token, text));
  // Supplied cases have one message. If it led to a preview, say yes (twice when asked again) to finish the order.
  if (!c.own) for (let i = 0; i < 2 && turns.at(-1)!.events.some((e) => e.type === 'preview'); i++) turns.push(await say(token, 'yes'));
  const result = { id: c.id, name: c.own ?? c.turns[0]!, city: c.profile.city, ...score(c, turns), turns };
  console.log(`${result.success ? 'PASS' : 'FAIL'}  ${c.id}  ${result.name.slice(0, 60)} (${c.profile.city})${[...result.violations.map((v) => `VIOLATION: ${v}`), ...result.reasons].map((r) => `\n        ${r}`).join('')}`);
  return result;
}

const queue = CASES.filter((c) => !only || only.includes(c.id));
const results: Awaited<ReturnType<typeof run>>[] = [];
await Promise.all(Array.from({ length: 4 }, async () => { for (let c = queue.shift(); c; c = queue.shift()) results.push(await run(c)); }));
results.sort((a, b) => a.id - b.id);

const turns = results.flatMap((r) => r.turns);
const thinking = turns.filter((t) => t.input > 0).map((t) => t.ms).sort((a, b) => a - b);
const at = (q: number) => ((thinking[Math.min(thinking.length - 1, Math.floor(thinking.length * q))] ?? 0) / 1000).toFixed(1);
const sum = (pick: (t: Turn) => number) => turns.reduce((n, t) => n + pick(t), 0);
const cost = (sum((t) => t.input) * PRICE.input + sum((t) => t.output) * PRICE.output) / 1e6;
const report = `| Measure | Result |
|---|---|
| Model | ${model} |
| Task success | ${results.filter((r) => r.success).length} of ${results.length} |
| Constraint violations | ${results.filter((r) => r.violations.length).length} |
| Average tool calls per request | ${(sum((t) => t.tools) / results.length).toFixed(1)} |
| Reply time when the model is used | ${at(0.5)} s median, ${at(0.95)} s at the 95th percentile |
| Estimated model cost | $${(cost / results.length).toFixed(4)} per request, $${cost.toFixed(3)} for the run |`;
console.log(`\n${report}`);
mkdirSync('evals/results', { recursive: true });
const file = `evals/results/${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json`;
writeFileSync(file, `${JSON.stringify({ base, model, report, results: results.map((r) => ({ ...r, turns: r.turns.map(({ events, ...t }) => ({ ...t, steps: events.filter((e) => e.type === 'step').map((e) => e.step.label) })) })) }, null, 1)}\n`);
console.log(`\nSaved ${file}`);
