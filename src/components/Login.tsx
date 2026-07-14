import React, { useState } from 'react';
import { login } from '../lib/api';
import { Lock, LogIn, AlertCircle } from 'lucide-react';

export const Login: React.FC = () => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);

    try {
      const data = await login(email, password);
      localStorage.setItem('solar_jwt', data.token);
      localStorage.setItem('solar_user', JSON.stringify(data.user));
      window.location.reload();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0A0B0D] flex items-center justify-center p-6">
      <div className="w-full max-w-sm">
        {/* Branding */}
        <div className="text-center mb-10">
          <div className="inline-flex items-center justify-center w-16 h-16 bg-yellow-500/10 border border-yellow-500/20 mb-4">
            <span className="text-3xl">☀️</span>
          </div>
          <h1 className="text-xl font-bold text-white tracking-widest uppercase font-mono">
            Sunny Side Up
          </h1>
          <p className="text-[10px] text-slate-500 mt-1 uppercase tracking-widest font-mono">
            Photovoltaic Telemetry Index
          </p>
        </div>

        {/* Form */}
        <form
          onSubmit={handleSubmit}
          className="bg-[#111318] border border-slate-800 p-6 space-y-5"
        >
          <div>
            <label className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block mb-2">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              placeholder="operator@sunnyside.local"
              className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white placeholder:text-slate-600 px-4 py-3 focus:outline-none focus:border-yellow-500 font-mono uppercase"
            />
          </div>

          <div>
            <label className="text-[9px] font-bold text-slate-500 uppercase tracking-widest block mb-2">
              Password
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              placeholder="••••••••"
              className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white placeholder:text-slate-600 px-4 py-3 focus:outline-none focus:border-yellow-500 font-mono"
            />
          </div>

          {error && (
            <div className="flex items-start gap-2.5 p-3 bg-rose-950/20 border border-rose-900/50">
              <AlertCircle size={14} className="text-rose-400 shrink-0 mt-0.5" />
              <p className="text-[10px] text-rose-400 font-mono uppercase">{error}</p>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-yellow-500 hover:bg-yellow-400 disabled:bg-slate-700 disabled:text-slate-500 text-slate-950 font-mono font-extrabold py-3 flex items-center justify-center gap-2 cursor-pointer uppercase tracking-wider text-xs transition-all"
          >
            {loading ? (
              <>
                <span className="animate-spin">⟳</span>
                Authenticating...
              </>
            ) : (
              <>
                <Lock size={12} />
                Sign In
              </>
            )}
          </button>
        </form>

        <p className="text-center text-[9px] text-slate-600 mt-4 font-mono uppercase">
          Authorized Operators Only — Sunny Side Up v2.1
        </p>
      </div>
    </div>
  );
};
