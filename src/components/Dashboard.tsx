import React, { useState, useEffect, useRef } from 'react';
import { LogEntry } from '../types';
import { MetricCard, EfficiencyGauge } from './MetricCard';
import { AnalyticsCharts } from './AnalyticsCharts';
import { Sun, Zap, Battery, Activity, RefreshCw, Wifi, WifiOff } from 'lucide-react';
import { SSEClient, TelemetryUpdate } from '../lib/sse';

interface DashboardProps {
  logs: LogEntry[];
  onLiveLog: (log: LogEntry) => void;
  sseClient: SSEClient | null;
}

interface LiveMetrics {
  solarWatts: number;
  inverterWatts: number;
  batterySoC: number | undefined;
  efficiency: number;
  lossWatts: number;
}

export const Dashboard: React.FC<DashboardProps> = ({ logs, onLiveLog, sseClient }) => {
  const [live, setLive] = useState<LiveMetrics | null>(null);
  const [sseConnected, setSseConnected] = useState(false);
  const [recentLogs, setRecentLogs] = useState<LogEntry[]>(logs.slice(-50));
  const clientRef = useRef<SSEClient | null>(null);

  useEffect(() => {
    setRecentLogs(logs.slice(-50));
  }, [logs]);

  useEffect(() => {
    if (!sseClient) return;

    const client = sseClient;
    clientRef.current = client;

    client.onMessage((data: TelemetryUpdate) => {
      const now = new Date().toISOString();
      const entry: LogEntry = {
        id: `live-${Date.now()}`,
        timestamp: now,
        solarVolts: data.solarVolts,
        solarAmps: data.solarAmps,
        solarWatts: data.solarWatts,
        inverterVolts: data.inverterVolts,
        inverterAmps: data.inverterAmps,
        inverterWatts: data.inverterWatts,
        efficiency: data.efficiency,
        lossWatts: data.lossWatts,
        panelTemp: data.panelTemp,
        gridFreq: data.gridFreq,
        batterySoC: data.batterySoC,
        systemMode: data.systemMode,
        weather: data.weather,
        notes: data.notes,
      };

      setLive({
        solarWatts: data.solarWatts,
        inverterWatts: data.inverterWatts,
        batterySoC: data.batterySoC,
        efficiency: data.efficiency,
        lossWatts: data.lossWatts,
      });

      onLiveLog(entry);
      setSseConnected(true);
    });

    client.onError(() => setSseConnected(false));
    client.connect();

    return () => {
      client.destroy();
    };
  }, [sseClient, onLiveLog]);

  const latest = live ?? (recentLogs.length > 0 ? recentLogs[recentLogs.length - 1] : null);

  return (
    <div className="space-y-6">
      {/* Live status badge */}
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          {sseConnected ? (
            <>
              <span className="flex items-center gap-1.5 text-[9px] font-bold text-emerald-400 uppercase tracking-widest font-mono">
                <span className="w-2 h-2 bg-emerald-400 rounded-full animate-pulse" />
                <Wifi size={10} /> Live Stream Active
              </span>
            </>
          ) : (
            <span className="flex items-center gap-1.5 text-[9px] font-bold text-slate-500 uppercase tracking-widest font-mono">
              <WifiOff size={10} />
              Offline / Simulated
            </span>
          )}
        </div>

        {/* Live power metrics — compact row */}
        {latest && (
          <div className="flex items-center gap-4 text-[10px] font-mono">
            <span className="text-yellow-500">
              ☀️ {latest.solarWatts?.toLocaleString() ?? 0} W
            </span>
            <span className="text-emerald-400">
              ⚡ {latest.inverterWatts?.toLocaleString() ?? 0} W
            </span>
            {latest.batterySoC !== undefined && (
              <span className="text-blue-400">
                🔋 {latest.batterySoC}%
              </span>
            )}
          </div>
        )}
      </div>

      {/* Metric cards grid */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <MetricCard
          title="Solar Input (DC)"
          value={live?.solarWatts ?? (latest?.solarWatts ?? 0).toLocaleString()}
          unit="W"
          icon={Sun}
          iconColor="text-yellow-500"
          iconBg="bg-yellow-500/10"
          description="Panel array DC generation"
        />
        <MetricCard
          title="Inverter Output (AC)"
          value={live?.inverterWatts ?? (latest?.inverterWatts ?? 0).toLocaleString()}
          unit="W"
          icon={Zap}
          iconColor="text-emerald-400"
          iconBg="bg-emerald-500/10"
          description="Grid-tied AC load"
        />
        <MetricCard
          title="Battery SoC"
          value={live?.batterySoC ?? (latest?.batterySoC ?? 0).toLocaleString()}
          unit="%"
          icon={Battery}
          iconColor="text-blue-400"
          iconBg="bg-blue-500/10"
          description="Hybrid storage level"
        />
        <MetricCard
          title="Conversion Ratio"
          value={live?.efficiency ?? (latest?.efficiency ?? 0).toFixed(1)}
          unit="%"
          icon={Activity}
          iconColor="text-yellow-500"
          iconBg="bg-yellow-500/10"
          description="DC → AC efficiency"
        />
      </div>

      {/* Efficiency gauge */}
      <EfficiencyGauge
        value={live?.efficiency ?? (latest?.efficiency ?? 0)}
        title="Inversion Efficiency"
        lossW={live?.lossWatts ?? (latest?.lossWatts ?? 0)}
      />

      {/* Charts */}
      <AnalyticsCharts logs={recentLogs} />
    </div>
  );
};
