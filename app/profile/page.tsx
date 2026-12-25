'use client';

import Link from 'next/link';
import { useEffect, useState, type FormEvent } from 'react';
import { api, messageOf, type Profile } from '../ui/client';
import { ProfileFields, readProfile } from '../ui/ProfileFields';

export default function ProfilePage() {
  const [profile, setProfile] = useState<Profile>();
  const [problem, setProblem] = useState('');
  const [saved, setSaved] = useState(false);
  const [token, setToken] = useState('');
  const [tokenNote, setTokenNote] = useState('');
  useEffect(() => { api<Profile>('profile').then(setProfile, (e) => setProblem(messageOf(e))); }, []);

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(''); setSaved(false);
    try { await api('profile', 'PUT', readProfile(event.currentTarget)); setSaved(true); } catch (error) { setProblem(messageOf(error)); }
  }
  async function logOut() { await api('logout', 'POST', {}).catch(() => {}); window.location.href = '/'; }
  async function tokens(method: 'POST' | 'DELETE') {
    setTokenNote('');
    try {
      const reply = await api<{ token?: string }>('token', method);
      setToken(reply.token ?? '');
      setTokenNote(reply.token ? 'Copy it now. It is shown only once and lasts 60 days.' : 'All your tokens have stopped working.');
    } catch (error) { setTokenNote(messageOf(error)); }
  }
  return (
    <main className="sheet">
      <h1>Your profile</h1>
      <p><Link href="/chat">Back to Genie</Link> <button type="button" className="link" onClick={logOut}>Log out</button></p>
      {!profile && !problem && <p style={{ marginTop: 24 }}>Loading your profile</p>}
      {profile && (
        <form onSubmit={save} onChange={() => setSaved(false)}>
          <ProfileFields value={profile} />
          {saved && <p className="saved" role="status">Saved. Genie will use this from now on.</p>}
          {problem && <p className="problem" role="alert">{problem}</p>}
          <button>Save changes</button>
        </form>
      )}
      {!profile && problem && <p className="problem" role="alert" style={{ marginTop: 24 }}>{problem}</p>}
      <section>
        <h2>Connect another AI app</h2>
        <p>Claude, Cursor and other MCP clients can order for you with a token. Your diet and allergies still apply. Treat the token like a password.</p>
        {token && <p className="token">{token}</p>}
        {tokenNote && <p role="status">{tokenNote}</p>}
        <div className="choices">
          <button className="quiet" type="button" onClick={() => tokens('POST')}>Create a token</button>
          <button className="no" type="button" onClick={() => tokens('DELETE')}>Stop all tokens</button>
        </div>
      </section>
    </main>
  );
}
