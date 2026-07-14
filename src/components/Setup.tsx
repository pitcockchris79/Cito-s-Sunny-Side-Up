import React, { useState } from 'react';
import { Sun, AlertCircle } from 'lucide-react';

export const Setup: React.FC = () => {
  return (
    <div className="min-h-screen bg-[#0A0B0D] flex items-center justify-center p-6">
      <div className="w-full max-w-md text-center">
        <div className="inline-flex items-center justify-center w-16 h-16 bg-yellow-500/10 border border-yellow-500/20 mb-6">
          <Sun size={28} className="text-yellow-500" />
        </div>
        <h1 className="text-xl font-bold text-white tracking-widest uppercase font-mono mb-2">
          Sunny Side Up
        </h1>
        <p className="text-[10px] text-slate-500 uppercase tracking-widest font-mono mb-8">
          No user account detected — setup required
        </p>

        <div className="bg-[#111318] border border-yellow-500/20 p-6 text-left space-y-4">
          <div className="flex items-start gap-2.5">
            <AlertCircle size={14} className="text-yellow-500 shrink-0 mt-0.5" />
            <div>
              <p className="text-[10px] font-bold text-yellow-500 uppercase tracking-widest mb-1">
                First Run Setup Required
              </p>
              <p className="text-[10px] text-slate-400 font-mono leading-normal">
                The backend has no user accounts. Create one via the API or run the
                backend setup script to provision your operator account.
              </p>
            </div>
          </div>

          <div className="bg-[#1A1C20] border border-slate-800 p-4 font-mono text-[10px] text-slate-400 space-y-2">
            <p className="text-slate-200 font-bold">POST /api/auth/register</p>
            <code className="block text-yellow-500">
              {'{ "email": "...", "password": "..." }'}
            </code>
            <p className="text-slate-500">
              Or run the server with <span className="text-yellow-500">--seed</span> flag
              to auto-provision a default account.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
