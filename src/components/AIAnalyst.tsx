import React, { useState, useEffect } from 'react';
import Markdown from 'react-markdown';
import { LogEntry, AIAnalysisReport, AIQuestionMessage } from '../types';
import { Cpu, RefreshCw, AlertCircle, FileText, CheckCircle, Sparkles, BookOpen, MessageSquare, Send, Trash2, Database } from 'lucide-react';
import { apiFetch } from '../lib/api';

interface AIAnalystProps {
  logs: LogEntry[];
  systemCapacityW: number;
}

export const AIAnalyst: React.FC<AIAnalystProps> = ({ logs, systemCapacityW }) => {
  const [loading, setLoading] = useState<boolean>(false);
  const [report, setReport] = useState<AIAnalysisReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadingStep, setLoadingStep] = useState<number>(0);
  const [range, setRange] = useState<'1H' | '6H' | '24H' | '7D' | 'ALL'>('24H');
  const abortRef = React.useRef<AbortController | null>(null);

  // Interactive Q&A state
  const [question, setQuestion] = useState<string>('');
  const [includeTelemetry, setIncludeTelemetry] = useState<boolean>(true);
  const [messages, setMessages] = useState<AIQuestionMessage[]>([]);
  const [asking, setAsking] = useState<boolean>(false);
  const [qaError, setQaError] = useState<string | null>(null);
  const askAbortRef = React.useRef<AbortController | null>(null);

  const effectiveIncludeTelemetry = includeTelemetry && logs.length > 0;

  const loadingTips = [
    "Reading voltage registers and DC current logs...",
    "Calculating conversion loss coefficients...",
    "Correlating cell temperatures with ambient solar factors...",
    "Checking for possible clipping thresholds in grid connection...",
    "Evaluating potential shading bottlenecks in recent records...",
    "Compiling health advice from expert photovoltaic engineers..."
  ];

  // Rotate loading tips every 2.5 seconds during execution
  useEffect(() => {
    let interval: NodeJS.Timeout;
    if (loading) {
      interval = setInterval(() => {
        setLoadingStep((prev) => (prev + 1) % loadingTips.length);
      }, 2500);
    } else {
      setLoadingStep(0);
    }
    return () => clearInterval(interval);
  }, [loading]);

  const handleCancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setLoading(false);
    setError("Diagnostic scan cancelled.");
  };

  const handleGenerateReport = async () => {
    if (logs.length === 0) return;
    
    setLoading(true);
    setError(null);
    setReport(null);

    const controller = new AbortController();
    abortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), 90000);

    try {
      // In local mode the server reads 100% of SQLite directly; send a lightweight
      // fallback slice only for cloud/Firebase mode so the browser upload stays tiny.
      const payloadLogs = logs.length > 500 ? logs.slice(-500) : logs;
      const response = await apiFetch("/api/analyze-performance", {
        method: "POST",
        body: JSON.stringify({ logs: payloadLogs, systemCapacityW, range }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`HTTP ${response.status}: Server returned non-JSON response.`);
      }

      if (!response.ok) {
        throw new Error(data.error || `HTTP ${response.status}: Failed to generate AI performance report.`);
      }

      setReport(data);
    } catch (err: any) {
      console.error(err);
      if (err?.name === "AbortError") {
        setError("Diagnostic timed out after 90s. Check server console for Gemini API errors.");
      } else {
        setError(err.message || "An unexpected error occurred during diagnostics.");
      }
    } finally {
      clearTimeout(timeoutId);
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleCancelAsk = () => {
    askAbortRef.current?.abort();
    askAbortRef.current = null;
    setAsking(false);
    setQaError("Question cancelled.");
  };

  const handleClearChat = () => {
    if (asking) handleCancelAsk();
    setMessages([]);
    setQaError(null);
  };

  const handleAskQuestion = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || asking) return;

    const sendTelemetry = effectiveIncludeTelemetry;
    const userMsg: AIQuestionMessage = {
      id: `u-${Date.now()}`,
      role: 'user',
      content: trimmed,
      timestamp: new Date().toISOString(),
      includedTelemetry: sendTelemetry,
      range: sendTelemetry ? range : undefined,
    };

    const priorHistory = messages.map((m) => ({ role: m.role, content: m.content }));
    setMessages((prev) => [...prev, userMsg]);
    setQuestion('');
    setQaError(null);
    setAsking(true);

    const controller = new AbortController();
    askAbortRef.current = controller;
    const timeoutId = setTimeout(() => controller.abort(), 90000);

    try {
      const payloadLogs = sendTelemetry
        ? (logs.length > 500 ? logs.slice(-500) : logs)
        : undefined;

      const response = await apiFetch("/api/ask-diagnostics", {
        method: "POST",
        body: JSON.stringify({
          question: trimmed,
          includeTelemetry: sendTelemetry,
          range,
          logs: payloadLogs,
          systemCapacityW,
          history: priorHistory,
          priorReport: sendTelemetry && report?.report ? report.report : undefined,
        }),
        signal: controller.signal,
      });

      const rawText = await response.text();
      let data: any = {};
      try {
        data = rawText ? JSON.parse(rawText) : {};
      } catch {
        throw new Error(`HTTP ${response.status}: Server returned non-JSON response.`);
      }

      if (!response.ok) {
        throw new Error(data.error || `HTTP ${response.status}: Failed to get answer from AI model.`);
      }

      const assistantMsg: AIQuestionMessage = {
        id: `a-${Date.now()}`,
        role: 'assistant',
        content: data.answer || "No response generated.",
        timestamp: data.timestamp || new Date().toISOString(),
        includedTelemetry: Boolean(data.includedTelemetry),
        range: data.range || range,
        telemetryCount: typeof data.telemetryCount === 'number' ? data.telemetryCount : undefined,
        model: data.model,
      };
      setMessages((prev) => [...prev, assistantMsg]);
    } catch (err: any) {
      console.error(err);
      if (err?.name === "AbortError") {
        setQaError("Request timed out or was cancelled.");
      } else {
        setQaError(err.message || "An unexpected error occurred while asking the AI model.");
      }
    } finally {
      clearTimeout(timeoutId);
      askAbortRef.current = null;
      setAsking(false);
    }
  };

  return (
    <div className="bg-[#111318] border border-slate-800 p-6">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-slate-800/80 mb-6">
        <div>
          <h2 className="text-xs font-bold text-white uppercase tracking-widest flex items-center gap-1.5">
            <Cpu size={16} className="text-yellow-500 animate-pulse" />
            Sunny Side Up AI Diagnostic
          </h2>
          <p className="text-[10px] text-slate-500 uppercase mt-0.5">
            Evaluate inverter performance indices using Google Gemini AI
          </p>
        </div>

        {logs.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1 bg-[#0A0B0D] border border-slate-800 p-1">
              {(['1H', '6H', '24H', '7D', 'ALL'] as const).map((r) => (
                <button
                  key={r}
                  type="button"
                  disabled={loading}
                  onClick={() => setRange(r)}
                  className={`px-2.5 py-1 text-[10px] font-mono font-bold uppercase transition-colors cursor-pointer disabled:opacity-50 ${
                    range === r ? 'bg-yellow-500 text-slate-950' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {r}
                </button>
              ))}
            </div>
            {loading ? (
              <button
                onClick={handleCancel}
                className="text-[10px] font-mono font-bold text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 px-4 py-2.5 transition-all cursor-pointer uppercase"
              >
                CANCEL SCAN
              </button>
            ) : (
              <button
                onClick={handleGenerateReport}
                className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 px-4 py-2.5 transition-all cursor-pointer flex items-center gap-2 uppercase"
              >
                <Sparkles size={12} />
                {report ? `RE-RUN (${range})` : `RUN DIAGNOSTIC (${range})`}
              </button>
            )}
          </div>
        )}
      </div>

      {logs.length === 0 ? (
        <div className="py-12 flex flex-col items-center justify-center border border-dashed border-slate-800 bg-[#1A1C20]/55 p-6">
          <div className="p-3 bg-[#111318] border border-slate-800 text-slate-500 rounded-none mb-3">
            <BookOpen size={20} />
          </div>
          <p className="text-xs font-mono font-bold text-slate-300 uppercase">DIAGNOSTIC DATA NOT DETECTED</p>
          <p className="text-[10px] text-slate-500 mt-1.5 max-w-xs text-center font-mono uppercase leading-normal">
            Requires at least one manual log or seed dataset to generate deep conversion models.
          </p>
        </div>
      ) : (
        <div className="space-y-4">
          {/* Default state: Prompt user to analyze if no report */}
          {!loading && !report && !error && (
            <div className="p-6 bg-[#1A1C20] border border-slate-800 flex flex-col items-center text-center">
              <span className="text-2xl mb-2">⚡</span>
              <h3 className="text-xs font-bold text-slate-200 uppercase">SOLAR CORE READY FOR SCAN</h3>
              <p className="text-[10px] text-slate-500 mt-1 max-w-sm font-mono leading-normal uppercase">
                Assistant will read {logs.length} telemetry records to evaluate conversion loss, track thermal thresholds, flag shading obstructions, and draft tuning recommendations.
              </p>
              <button
                onClick={handleGenerateReport}
                className="mt-4 text-[10px] font-mono font-bold text-slate-300 bg-[#111318] hover:bg-slate-800 border border-slate-800 px-5 py-2 transition-all uppercase flex items-center gap-1.5"
              >
                <Sparkles size={12} className="text-yellow-500" />
                AUDIT {logs.length} REGISTER RECORDS
              </button>
            </div>
          )}

          {/* Loading state with facts */}
          {loading && (
            <div className="py-16 flex flex-col items-center justify-center bg-[#1A1C20]/40 border border-slate-800">
              <RefreshCw size={24} className="text-yellow-500 animate-spin mb-4" />
              <p className="text-xs font-bold text-white uppercase tracking-wider animate-pulse">RUNNING TELEMETRY EVALUATION...</p>
              <p className="text-[10px] text-slate-400 mt-3 font-mono bg-[#111318] border border-slate-800 px-4 py-1.5 uppercase leading-normal text-center max-w-md">
                {loadingTips[loadingStep]}
              </p>
            </div>
          )}

          {/* Error fallback */}
          {error && (
            <div className="p-5 bg-rose-950/20 border border-rose-900/50 text-rose-300 flex items-start gap-3.5">
              <AlertCircle className="text-rose-400 shrink-0 mt-0.5" size={16} />
              <div>
                <h4 className="text-xs font-bold text-rose-400 uppercase tracking-wider">DIAGNOSTIC FAILURE</h4>
                <p className="text-[10px] text-rose-400 mt-1 leading-normal uppercase">
                  {error}
                </p>
                {error.includes("API Key") && (
                  <div className="mt-3.5 p-3 bg-[#111318] border border-slate-800 text-[10px] text-slate-400 leading-normal uppercase">
                    <p className="text-slate-200 font-bold mb-1">To configure your Gemini API Key:</p>
                    1. Navigate to Google AI Studio Workspace.<br />
                    2. Click Settings &gt; Secrets panel.<br />
                    3. Bind key to <code className="bg-[#1A1C20] text-yellow-500 px-1 rounded border border-slate-800 font-mono text-xxs lowercase">GEMINI_API_KEY</code>.<br />
                    4. Rerun smart diagnostic pipeline.
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Generated Report */}
          {report && !loading && (
            <div className="bg-[#1A1C20] border border-slate-800 p-6 md:p-8">
              <div className="flex items-center justify-between border-b border-slate-800 pb-4 mb-6">
                <div className="flex items-center gap-2">
                  <div className="p-1.5 bg-[#111318] text-emerald-400 border border-slate-800">
                    <CheckCircle size={14} />
                  </div>
                  <div>
                    <span className="text-[8px] font-bold text-slate-500 tracking-wider uppercase">System Diagnostic</span>
                    <h3 className="text-xs font-bold text-white uppercase">Health Report Generated</h3>
                  </div>
                </div>
                <div className="text-[9px] font-mono text-slate-500">
                  TIME: {new Date(report.timestamp).toLocaleTimeString()}
                </div>
              </div>

              {/* Styled markdown container */}
              <div className="text-xs text-slate-300 leading-relaxed space-y-4 max-w-none font-sans select-text">
                <Markdown>{report.report}</Markdown>
              </div>

              {/* Disclaimer */}
              <div className="mt-8 pt-4 border-t border-slate-800 flex items-center gap-2">
                <FileText size={12} className="text-slate-500" />
                <span className="text-[9px] font-bold text-slate-500 italic uppercase leading-normal">
                  Sunny Side Up diagnostics are AI-generated based on registers. Consult a qualified, licensed electrician prior to any physical array modification or line maintenance.
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Interactive Ask-the-Model Q&A Section */}
      <div className="mt-6 pt-6 border-t border-slate-800/80">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <div className="flex items-center gap-2">
            <MessageSquare size={14} className="text-yellow-500" />
            <h3 className="text-xs font-bold text-white uppercase tracking-wider">
              Ask AI Model
            </h3>
            <span className="text-[9px] font-mono text-slate-500 uppercase">
              Direct Q&amp;A &amp; Follow-Ups
            </span>
          </div>
          {messages.length > 0 && (
            <button
              type="button"
              onClick={handleClearChat}
              className="text-[10px] font-mono font-bold text-slate-400 hover:text-rose-300 bg-[#0A0B0D] border border-slate-800 px-2.5 py-1 transition-colors cursor-pointer uppercase flex items-center gap-1"
            >
              <Trash2 size={11} />
              CLEAR THREAD
            </button>
          )}
        </div>

        {/* Conversation Thread */}
        {messages.length > 0 && (
          <div className="space-y-3 mb-4 max-h-[460px] overflow-y-auto pr-1">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={
                  msg.role === 'user'
                    ? 'bg-[#0A0B0D] border border-slate-800 p-3.5'
                    : 'bg-[#1A1C20] border border-slate-800 p-4'
                }
              >
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <div className="flex items-center gap-2">
                    <span
                      className={`text-[9px] font-mono font-bold uppercase tracking-wider ${
                        msg.role === 'user' ? 'text-yellow-500' : 'text-emerald-400'
                      }`}
                    >
                      {msg.role === 'user' ? 'YOU' : 'SUNNY SIDE UP AI'}
                    </span>
                    {msg.role === 'user' && (
                      <span
                        className={`text-[8px] font-mono uppercase px-1.5 py-0.5 border ${
                          msg.includedTelemetry
                            ? 'text-yellow-400 bg-yellow-500/10 border-yellow-500/30'
                            : 'text-slate-400 bg-slate-800/60 border-slate-700'
                        }`}
                      >
                        {msg.includedTelemetry ? `WITH ${msg.range || range} LOGS` : 'NO LOGS'}
                      </span>
                    )}
                    {msg.role === 'assistant' && msg.includedTelemetry && typeof msg.telemetryCount === 'number' && (
                      <span className="text-[8px] font-mono uppercase text-slate-400 bg-[#111318] border border-slate-800 px-1.5 py-0.5">
                        {msg.telemetryCount} LOGS ({msg.range || range})
                      </span>
                    )}
                  </div>
                  <span className="text-[9px] font-mono text-slate-500">
                    {new Date(msg.timestamp).toLocaleTimeString()}
                  </span>
                </div>

                {msg.role === 'user' ? (
                  <p className="text-xs text-slate-200 whitespace-pre-wrap leading-relaxed">
                    {msg.content}
                  </p>
                ) : (
                  <div className="text-xs text-slate-300 leading-relaxed space-y-3 max-w-none font-sans select-text">
                    <Markdown>{msg.content}</Markdown>
                  </div>
                )}
              </div>
            ))}

            {asking && (
              <div className="bg-[#1A1C20]/60 border border-slate-800 p-4 flex items-center gap-3">
                <RefreshCw size={14} className="text-yellow-500 animate-spin shrink-0" />
                <span className="text-[10px] font-mono text-slate-300 uppercase">
                  {effectiveIncludeTelemetry
                    ? `Querying model with ${range} telemetry context...`
                    : 'Querying model with hardware profile...'}
                </span>
              </div>
            )}
          </div>
        )}

        {/* Q&A Error */}
        {qaError && (
          <div className="mb-3 p-3 bg-rose-950/20 border border-rose-900/50 text-rose-300 flex items-center gap-2.5">
            <AlertCircle className="text-rose-400 shrink-0" size={14} />
            <span className="text-[10px] font-mono text-rose-300 uppercase leading-normal">
              {qaError}
            </span>
          </div>
        )}

        {/* Input Form + Telemetry Checkbox */}
        <form onSubmit={handleAskQuestion} className="space-y-2.5">
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              disabled={asking}
              maxLength={2000}
              placeholder={
                effectiveIncludeTelemetry
                  ? `Ask about your ${range} logs (e.g. "Why did battery voltage dip?" or "Am I clipping?")...`
                  : 'Ask a general solar, battery, or inverter question...'
              }
              className="flex-1 bg-[#0A0B0D] border border-slate-800 focus:border-yellow-500/70 focus:outline-none px-3.5 py-2.5 text-xs text-slate-100 placeholder:text-slate-600 font-mono disabled:opacity-50"
            />
            {asking ? (
              <button
                type="button"
                onClick={handleCancelAsk}
                className="text-[10px] font-mono font-bold text-rose-300 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 px-4 py-2.5 transition-all cursor-pointer uppercase shrink-0"
              >
                CANCEL
              </button>
            ) : (
              <button
                type="submit"
                disabled={!question.trim()}
                className="text-[10px] font-mono font-bold text-slate-950 bg-yellow-500 hover:bg-yellow-400 disabled:bg-slate-800 disabled:text-slate-500 px-5 py-2.5 transition-all cursor-pointer disabled:cursor-not-allowed flex items-center justify-center gap-1.5 uppercase shrink-0"
              >
                <Send size={12} />
                ASK
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2">
            <label
              className={`inline-flex items-center gap-2 text-[10px] font-mono uppercase select-none ${
                logs.length > 0 ? 'text-slate-300 cursor-pointer' : 'text-slate-600 cursor-not-allowed'
              }`}
            >
              <input
                type="checkbox"
                checked={effectiveIncludeTelemetry}
                disabled={logs.length === 0 || asking}
                onChange={(e) => setIncludeTelemetry(e.target.checked)}
                className="accent-yellow-500 w-3.5 h-3.5 cursor-pointer disabled:cursor-not-allowed"
              />
              <Database size={11} className={effectiveIncludeTelemetry ? 'text-yellow-500' : 'text-slate-600'} />
              <span>
                Include telemetry logs ({range})
                {logs.length === 0 && ' — no logs recorded yet'}
              </span>
            </label>
            <span className="text-[9px] font-mono text-slate-500 uppercase">
              {effectiveIncludeTelemetry
                ? 'Sends sampled logs + hardware specs' + (report ? ' + latest report' : '')
                : 'Sends hardware profile only (no logs)'}
            </span>
          </div>
        </form>
      </div>
    </div>
  );
};
