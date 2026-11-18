import React, { Component, ErrorInfo, ReactNode } from 'react';
import { AlertTriangle, RefreshCw, Database, Terminal, ShieldAlert } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  error: Error | null;
  errorInfo: ErrorInfo | null;
}

export class ErrorBoundary extends Component<Props, State> {
  constructor(props: Props) {
    super(props);
    this.state = {
      hasError: false,
      error: null,
      errorInfo: null,
    };
  }

  static getDerivedStateFromError(error: Error): State {
    return {
      hasError: true,
      error,
      errorInfo: null,
    };
  }

  componentDidCatch(error: Error, errorInfo: ErrorInfo) {
    console.error('ErrorBoundary caught an unhandled exception:', error, errorInfo);
    this.setState({
      error,
      errorInfo,
    });
  }

  handleReload = () => {
    window.location.reload();
  };

  handleSwitchLocal = () => {
    localStorage.setItem('solar_logger_storage_mode', 'local');
    window.location.reload();
  };

  handleClearCacheAndReload = () => {
    localStorage.removeItem('solar_logger_logs');
    localStorage.removeItem('solar_logger_system_mode');
    localStorage.removeItem('solar_logger_utility_rate');
    window.location.reload();
  };

  render() {
    if (this.state.hasError) {
      const errorMessage = this.state.error?.message || 'Unknown runtime error occurred.';
      return (
        <div className="min-h-screen bg-[#0A0B0E] text-slate-100 font-mono flex items-center justify-center p-4">
          <div className="max-w-xl w-full bg-[#111318] border border-red-500/40 p-6 space-y-5 shadow-2xl shadow-red-500/10">
            
            <div className="flex items-center gap-3 border-b border-slate-800 pb-4">
              <div className="p-2.5 bg-red-500/10 border border-red-500/30 text-red-400">
                <AlertTriangle size={24} />
              </div>
              <div>
                <h1 className="text-sm font-bold tracking-widest text-white uppercase font-mono">
                  SUNNY SIDE UP TELEMETRY EXCEPTION
                </h1>
                <p className="text-[10px] text-slate-400 uppercase tracking-widest font-mono mt-0.5">
                  Dashboard Render Intercepted &bull; Auto-Recovery Available
                </p>
              </div>
            </div>

            <div className="bg-[#161820] border border-slate-800 p-4 space-y-2">
              <span className="text-[9px] font-bold text-red-400 uppercase font-mono flex items-center gap-1.5">
                <ShieldAlert size={12} />
                Exception Details
              </span>
              <p className="text-[11px] text-slate-300 font-sans leading-relaxed break-words">
                {errorMessage}
              </p>
            </div>

            {this.state.errorInfo && (
              <div className="bg-[#0A0B0E] border border-slate-800 p-3 rounded text-[9px] text-slate-500 font-mono overflow-x-auto max-h-32">
                <div className="text-slate-400 font-bold mb-1 flex items-center gap-1">
                  <Terminal size={10} />
                  Component Stack:
                </div>
                <pre>{this.state.errorInfo.componentStack}</pre>
              </div>
            )}

            <div className="pt-2 flex flex-col sm:flex-row gap-2.5">
              <button
                onClick={this.handleReload}
                className="flex-1 py-2.5 px-3 bg-yellow-500 hover:bg-yellow-400 text-slate-950 text-[10px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <RefreshCw size={12} />
                RELOAD DASHBOARD
              </button>

              <button
                onClick={this.handleSwitchLocal}
                className="flex-1 py-2.5 px-3 bg-[#1A1C20] hover:bg-slate-800 text-slate-200 border border-slate-700 text-[10px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer transition"
              >
                <Database size={12} className="text-amber-400" />
                LOCAL / OFFLINE MODE
              </button>

              <button
                onClick={this.handleClearCacheAndReload}
                className="py-2.5 px-3 bg-red-500/10 hover:bg-red-500/20 text-red-400 border border-red-500/30 text-[10px] font-mono font-bold uppercase cursor-pointer transition"
              >
                RESET CACHE
              </button>
            </div>

          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
