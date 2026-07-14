import React, { useState, useCallback } from 'react';
import { LogEntry } from '../types';
import { LogTable } from './LogTable';
import { Calendar, Search, Download, Database, RefreshCw } from 'lucide-react';
import { fetchTelemetry, TelemetryRecord } from '../lib/api';

interface HistoryProps {
  allLogs: LogEntry[];
  onDeleteLog: (id: string) => void;
  onClearLogs: () => void;
}

export const History: React.FC<HistoryProps> = ({ allLogs, onDeleteLog, onClearLogs }) => {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fetchedLogs, setFetchedLogs] = useState<LogEntry[]>([]);
  const [from, setFrom] = useState<string>('');
  const [to, setTo] = useState<string>('');
  const [limit, setLimit] = useState<number>(500);
  const [usedFetch, setUsedFetch] = useState(false);

  const handleFetch = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const records = await fetchTelemetry({
        from: from || undefined,
        to: to || undefined,
        limit,
      });
      const logs: LogEntry[] = records.map((r: TelemetryRecord) => ({ ...r }));
      setFetchedLogs(logs);
      setUsedFetch(true);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to fetch');
    } finally {
      setLoading(false);
    }
  }, [from, to, limit]);

  const displayLogs = usedFetch ? fetchedLogs : allLogs;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="bg-[#111318] border border-slate-800 p-6">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800/80">
          <div>
            <h2 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
              <Calendar size={16} className="text-yellow-500" />
              Historical Telemetry Archive
            </h2>
            <p className="text-[10px] text-slate-500 uppercase mt-0.5 font-mono">
              Query logged records from the backend database
            </p>
          </div>
          <button
            onClick={() => {
              setUsedFetch(false);
              setFetchedLogs([]);
            }}
            className="text-[10px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] border border-slate-800 px-4 py-2.5 flex items-center gap-2 transition-all uppercase"
          >
            <RefreshCw size={11} />
            Show Local
          </button>
        </div>

        {/* Query form */}
        <div className="grid grid-cols-1 md:grid-cols-12 gap-3 mt-5">
          <div className="md:col-span-3">
            <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
              From (ISO)
            </label>
            <input
              type="datetime-local"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono"
            />
          </div>
          <div className="md:col-span-3">
            <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
              To (ISO)
            </label>
            <input
              type="datetime-local"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono"
            />
          </div>
          <div className="md:col-span-2">
            <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1.5">
              Max Records
            </label>
            <input
              type="number"
              min={1}
              max={10000}
              value={limit}
              onChange={(e) => setLimit(Number(e.target.value))}
              className="w-full text-xs bg-[#1A1C20] border border-slate-800 text-white px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono"
            />
          </div>
          <div className="md:col-span-4 flex items-end gap-2">
            <button
              onClick={handleFetch}
              disabled={loading}
              className="flex-1 bg-yellow-500 hover:bg-yellow-400 disabled:bg-slate-700 text-slate-950 font-mono font-bold py-2.5 flex items-center justify-center gap-2 cursor-pointer uppercase text-xs transition-all"
            >
              {loading ? (
                <>
                  <RefreshCw size={11} className="animate-spin" />
                  Fetching...
                </>
              ) : (
                <>
                  <Search size={11} />
                  Query Backend
                </>
              )}
            </button>
          </div>
        </div>

        {error && (
          <div className="mt-4 p-3 bg-rose-950/20 border border-rose-900/50 text-[10px] text-rose-400 font-mono uppercase">
            {error}
          </div>
        )}

        {usedFetch && (
          <div className="mt-3 text-[9px] text-emerald-400 font-mono uppercase flex items-center gap-1.5">
            <Database size={10} />
            Showing {displayLogs.length} records from backend
          </div>
        )}
      </div>

      {/* Log table */}
      {displayLogs.length > 0 ? (
        <LogTable
          logs={displayLogs}
          onDeleteLog={onDeleteLog}
          onClearLogs={onClearLogs}
        />
      ) : (
        <div className="bg-[#111318] border border-slate-800 p-12 text-center">
          <p className="text-xs font-mono text-slate-500 uppercase">
            No records to display
          </p>
        </div>
      )}
    </div>
  );
};
