import Link from 'next/link';
import { Thali } from './ui/Thali';

export default function Home() {
  return (
    <main className="landing">
      <div className="words">
        <h1>Tell Genie what you feel like eating.</h1>
        <p className="lead">Genie searches 120 restaurants in six Indian cities and builds your order. Your diet, allergies and budget are checked in code, and nothing is ordered until you say yes.</p>
        <div className="actions">
          <Link className="button" href="/signup">Create an account</Link>
          <Link className="button quiet" href="/login">Log in</Link>
        </div>
        <p className="hint">Restaurants, orders and deliveries here are simulated. No real food or money is involved.</p>
        <p className="hint">Using your own AI client? Connect it to <code>/mcp</code>. Setup steps are in the <a href="https://github.com/HarmanBhangu1313/twiggy-genie#readme">README</a>.</p>
      </div>
      <div className="plate"><Thali /></div>
    </main>
  );
}
