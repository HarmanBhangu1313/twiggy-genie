'use client';

import Link from 'next/link';
import { useState, type FormEvent } from 'react';
import { api, messageOf } from '../ui/client';
import { ProfileFields, readProfile } from '../ui/ProfileFields';

export default function SignUp() {
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);
    setBusy(true); setProblem('');
    try {
      await api('signup', 'POST', { ...readProfile(form), email: data.get('email'), password: data.get('password') });
      window.location.href = '/chat';
    } catch (error) { setProblem(messageOf(error)); setBusy(false); }
  }
  return (
    <main className="sheet">
      <h1>Create your account</h1>
      <p>Genie uses this to pick food you can eat. Already have an account? <Link href="/login">Log in</Link></p>
      <form onSubmit={submit}>
        <div className="pair">
          <div><label htmlFor="email">Email</label><input id="email" name="email" type="email" required autoComplete="email" /></div>
          <div><label htmlFor="password">Password</label><input id="password" name="password" type="password" required minLength={8} autoComplete="new-password" aria-describedby="password-hint" /><p className="hint" id="password-hint">At least 8 characters</p></div>
        </div>
        <ProfileFields />
        {problem && <p className="problem" role="alert">{problem}</p>}
        <button disabled={busy}>{busy ? 'Creating your account' : 'Create account'}</button>
      </form>
    </main>
  );
}
