import React, { useState, useEffect, useCallback } from 'react';
import { Inverter } from '../lib/api';
import { fetchInverters, createInverter, deleteInverter } from '../lib/api';
import { Cpu, PlusCircle, Trash2, RefreshCw, AlertCircle, Server } from 'lucide-react';

export const InvertersPanel: React.FC = () => {
  const [inverters, setInverters] = useState<Inverter[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);

  // Form state
  const [name, setName] = useState('');
  const [model, setModel] = useState('');
  const [maxCapacityW, setMaxCapacityW] = useState<string>('4000');

  const loadInverters = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchInverters();
      setInverters(data);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to load inverters');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInverters();
  }, [loadInverters]);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      await createInverter({
        name: name.trim(),
        model: model.trim(),
        maxCapacityW: parseInt(maxCapacityW) || 4000,
      });
      setName('');
      setModel('');
      setMaxCapacityW('4000');
      setShowForm(false);
      await loadInverters();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to create inverter');
    } finally {
      setLoading(false);
    }
  };

  const handleDelete = async (id: string) => {
    if (!window.confirm('Delete this inverter?')) return;
    setLoading(true);
    setError(null);
    try {
      await deleteInverter(id);
      await loadInverters();
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : 'Failed to delete');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="bg-[#111318] border border-slate-800 p-6">
      {/* Header */}
      <div className="flex items-center justify-between pb-5 border-b border-slate-800/80 mb-5">
        <div>
          <h2 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
            <Cpu size={16} className="text-yellow-500" />
            Inverter Fleet Registry
          </h2>
          <p className="text-[10px] text-slate-500 uppercase mt-0.5 font-mono">
            Manage registered solar inverters
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={loadInverters}
            disabled={loading}
            className="text-[10px] font-mono font-bold text-slate-400 hover:text-white bg-[#1A1C20] border border-slate-800 px-3 py-2 flex items-center gap-1.5 transition-all uppercase"
          >
            <RefreshCw size={10} className={loading ? 'animate-spin' : ''} />
            Refresh
          </button>
          <button
            onClick={() => setShowForm(!showForm)}
            className="text-[10px] font-mono font-bold bg-yellow-500 hover:bg-yellow-400 text-slate-950 px-4 py-2 flex items-center gap-1.5 transition-all uppercase"
          >
            <PlusCircle size={10} />
            Add
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 p-3 bg-rose-950/20 border border-rose-900/50 flex items-start gap-2.5">
          <AlertCircle size={14} className="text-rose-400 shrink-0 mt-0.5" />
          <p className="text-[10px] text-rose-400 font-mono uppercase">{error}</p>
        </div>
      )}

      {/* Add form */}
      {showForm && (
        <form
          onSubmit={handleAdd}
          className="mb-5 p-4 bg-[#1A1C20] border border-slate-800 space-y-3"
        >
          <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
            <div>
              <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1">
                Name
              </label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                required
                placeholder="Rooftop Array A"
                className="w-full text-xs bg-[#111318] border border-slate-800 text-white placeholder:text-slate-600 px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono uppercase"
              />
            </div>
            <div>
              <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1">
                Model
              </label>
              <input
                type="text"
                value={model}
                onChange={(e) => setModel(e.target.value)}
                required
                placeholder="EASUN SMHA-4KW"
                className="w-full text-xs bg-[#111318] border border-slate-800 text-white placeholder:text-slate-600 px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono uppercase"
              />
            </div>
            <div>
              <label className="text-[9px] font-bold text-slate-500 uppercase block mb-1">
                Max Capacity (W)
              </label>
              <input
                type="number"
                value={maxCapacityW}
                onChange={(e) => setMaxCapacityW(e.target.value)}
                required
                min={1}
                className="w-full text-xs bg-[#111318] border border-slate-800 text-white px-3 py-2 focus:outline-none focus:border-yellow-500 font-mono"
              />
            </div>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={loading}
              className="bg-yellow-500 hover:bg-yellow-400 disabled:bg-slate-700 text-slate-950 font-mono font-bold py-2 px-5 flex items-center gap-1.5 text-xs uppercase cursor-pointer transition-all"
            >
              <PlusCircle size={11} />
              Register Inverter
            </button>
            <button
              type="button"
              onClick={() => setShowForm(false)}
              className="bg-[#1A1C20] border border-slate-800 text-slate-400 font-mono font-bold py-2 px-4 text-xs uppercase cursor-pointer transition-all"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Inverter list */}
      {inverters.length === 0 && !loading ? (
        <div className="py-10 text-center border border-dashed border-slate-800">
          <Server size={20} className="text-slate-600 mx-auto mb-2" />
          <p className="text-xs font-mono text-slate-500 uppercase">
            No inverters registered
          </p>
        </div>
      ) : (
        <div className="space-y-2">
          {inverters.map((inv) => (
            <div
              key={inv.id}
              className="flex items-center justify-between p-4 bg-[#1A1C20] border border-slate-800 hover:border-slate-700 transition-all"
            >
              <div>
                <div className="text-xs font-bold text-white font-mono uppercase">
                  {inv.name}
                </div>
                <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                  {inv.model} · {inv.maxCapacityW.toLocaleString()} W max
                </div>
                <div className="text-[9px] text-slate-600 font-mono mt-0.5">
                  Added {new Date(inv.createdAt).toLocaleString()}
                </div>
              </div>
              <button
                onClick={() => handleDelete(inv.id)}
                className="p-2 text-slate-500 hover:text-rose-400 hover:bg-rose-950/20 border border-slate-800 transition-all cursor-pointer"
              >
                <Trash2 size={12} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
