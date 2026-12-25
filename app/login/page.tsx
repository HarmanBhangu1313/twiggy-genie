'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, messageOf } from '../ui/client';

export default function LogIn() {
  const [problem, setProblem] = useState('');
  const [newHere, setNewHere] = useState(false);
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    setBusy(true); setProblem('');
    try {
      await api('login', 'POST', { email: data.get('email'), password: data.get('password') });
      window.location.href = '/chat';
    } catch (error) { setProblem(messageOf(error)); setNewHere((error as { code?: string }).code === 'WRONG_LOGIN'); setBusy(false); }
  }
  return (
    <main className="sheet">
      <h1>Log in</h1>
      <p>New to Twiggy? <Link href="/signup">Create an account</Link></p>
      <form onSubmit={submit}>
        <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
        <div><label htmlFor="password">Password</label><input id="password" name="password" type="password" required autoComplete="current-password" /></div>
        {problem && <p className="problem" role="alert">{problem}{newHere && <> New here? <Link href="/signup">Create an account</Link>.</>}</p>}
        <button disabled={busy}>{busy ? 'Logging in' : 'Log in'}</button>
      </form>
    </main>
  );
}
