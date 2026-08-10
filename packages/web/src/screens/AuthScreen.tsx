import { useState } from 'react';
import { InlineNotice } from '../components/Feedback.js';

export function AuthScreen({ onAuthenticated }: { onAuthenticated: (token: string) => void }) {
  const [token, setToken] = useState('');
  const [error, setError] = useState<string | null>(null);

  function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = token.trim();
    if (!value) {
      setError('Paste an admin token to access this project.');
      return;
    }
    setError(null);
    onAuthenticated(value);
  }

  return (
    <div className="auth-page">
      <div className="auth-decoration auth-decoration--one" />
      <div className="auth-decoration auth-decoration--two" />
      <main className="auth-card">
        <div className="brand brand--large"><span className="brand__mark" aria-hidden="true">A</span><span>AgentBoard</span></div>
        <div className="eyebrow">Client-owned agent control plane</div>
        <h1>Make every Jira ticket ready for action.</h1>
        <p className="auth-card__intro">Collaborate with your customer-owned agent using the context your team already trusts: Jira, Confluence and GitHub.</p>
        <form onSubmit={submit} className="auth-form">
          <label className="field">
            <span className="field__label">Admin token</span>
            <input
              className="text-input"
              type="password"
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="Paste token"
              autoComplete="current-password"
              autoFocus
            />
            <span className="field__hint">Stored for this browser session only. Never put tokens in a URL.</span>
          </label>
          {error ? <InlineNotice tone="error">{error}</InlineNotice> : null}
          <button className="button button--primary button--full" type="submit">Open workspace <span aria-hidden="true">→</span></button>
        </form>
        <p className="auth-card__footnote"><span className="lock-mark" aria-hidden="true">⌁</span> API requests stay on this AgentBoard origin.</p>
      </main>
    </div>
  );
}
