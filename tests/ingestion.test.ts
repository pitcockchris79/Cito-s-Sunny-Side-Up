import { describe, expect, it } from 'vitest';
import { sanitizeIngestedLog } from '../server/ingestion.js';

describe('Ingestion Guardrails & Normalization', () => {
  it('drops corrupted partial Modbus reads where acW > 20 but acV = 0 and battA ~ 0', () => {
    const res = sanitizeIngestedLog({
      solarVolts: 0,
      solarAmps: 0,
      solarWatts: 0,
      inverterVolts: 0,
      inverterWatts: 185,
      batteryVolts: 25.4,
      batteryAmps: 0,
      efficiency: 99,
    });
    expect(res.action).toBe('drop');
    expect(res.reason).toBe('modbus_partial_read_ac_volts_zero');
  });

  it('smooths transient mode-shift rows (acW > 20, !bypass, battA ~ 0) and clamps impossible efficiency', () => {
    const res = sanitizeIngestedLog({
      solarVolts: 110,
      solarAmps: 0,
      solarWatts: 0,
      inverterVolts: 119.8,
      inverterWatts: 220,
      batteryVolts: 25.0,
      batteryAmps: 0.05,
      efficiency: 99.4,
      extra: { mainsBypass: false },
    });
    expect(res.action).toBe('keep');
    expect(res.entry!.extra.transientSmoothed).toBe(true);
    expect(res.entry!.batteryAmps).toBeGreaterThan(8); // derived discharge amps
    expect(res.entry!.efficiency).toBeLessThanOrEqual(94.5);
    expect(res.entry!.extra.batteryFlowState).toBe('DISCHARGING');
    expect(res.entry!.extra.batteryDisplayAmps).toBeLessThan(0);
  });

  it('maps raw negative charging battA to positive consumer batteryDisplayAmps (+)', () => {
    const res = sanitizeIngestedLog({
      solarVolts: 78,
      solarAmps: 4.5,
      solarWatts: 350,
      inverterVolts: 119.5,
      inverterWatts: 0,
      batteryVolts: 28.4,
      batteryAmps: -17.2,
      efficiency: 0,
      extra: { mainsBypass: true, acCharging: true },
    });
    expect(res.action).toBe('keep');
    expect(res.entry!.extra.batteryDisplayAmps).toBe(17.2);
    expect(res.entry!.extra.batteryFlowState).toBe('CHARGING');
  });

  it('contextualizes idle PV voltage (pvV > 5V, pvA = 0, pvW = 0) as Standby (Voc)', () => {
    const res = sanitizeIngestedLog({
      solarVolts: 109.9,
      solarAmps: 0,
      solarWatts: 0,
      inverterVolts: 119.7,
      inverterWatts: 150,
      batteryVolts: 25.3,
      batteryAmps: 7.4,
      efficiency: 81.2,
      extra: { mainsBypass: false },
    });
    expect(res.action).toBe('keep');
    expect(res.entry!.extra.pvState).toBe('STANDBY_VOC');
    expect(res.entry!.extra.pvStatusLabel).toBe('Standby (Voc)');
    expect(res.entry!.extra.batteryDisplayAmps).toBe(-7.4);
    expect(res.entry!.extra.batteryFlowState).toBe('DISCHARGING');
  });

  it('replaces epoch/unsynced device timestamps (no NTP) with server receive time', () => {
    const before = Date.now();
    const res = sanitizeIngestedLog({
      timestamp: '1970-01-01T00:00:00Z',
      solarVolts: 60, solarAmps: 5, solarWatts: 300,
      inverterVolts: 120, inverterWatts: 200,
      batteryVolts: 27, batteryAmps: -5, efficiency: 90,
    });
    expect(res.action).toBe('keep');
    expect(Date.parse(res.entry!.timestamp)).toBeGreaterThanOrEqual(before);
    expect(res.entry!.extra.clockUnsynced).toBe(true);
  });

  it('keeps valid device timestamps untouched', () => {
    const res = sanitizeIngestedLog({
      timestamp: '2026-11-30T12:00:00Z',
      solarVolts: 60, solarAmps: 5, solarWatts: 300,
      inverterVolts: 120, inverterWatts: 200,
      batteryVolts: 27, batteryAmps: -5, efficiency: 90,
    });
    expect(res.entry!.timestamp).toBe('2026-11-30T12:00:00Z');
    expect(res.entry!.extra.clockUnsynced).toBeUndefined();
  });

  it('slew-rate limits unrealistic SoC spikes from voltage-lookup tables', () => {
    const t0 = Date.parse('2026-12-02T13:00:00Z');
    const res = sanitizeIngestedLog(
      {
        timestamp: '2026-12-02T13:02:00Z', // 2 minutes later -> max +4%
        solarVolts: 355, solarAmps: 0.5, solarWatts: 177,
        inverterVolts: 120, inverterWatts: 107,
        batteryVolts: 30.0, batteryAmps: -7.7, batterySoC: 100, efficiency: 90,
      },
      undefined,
      { soc: 22, tsMs: t0 }
    );
    expect(res.action).toBe('keep');
    expect(res.entry!.batterySoC).toBe(26);
    expect(res.entry!.extra.rawBatterySoC).toBe(100);
    expect(res.entry!.extra.socSmoothed).toBe(true);
  });

  it('holds last known SoC across brief undefined dropouts and re-locks after long gaps', () => {
    const t0 = Date.parse('2026-12-02T14:00:00Z');
    const held = sanitizeIngestedLog(
      {
        timestamp: '2026-12-02T14:03:00Z', // 3 min later, missing batterySoC
        solarVolts: 109, solarAmps: 0, solarWatts: 0,
        inverterVolts: 120, inverterWatts: 158,
        batteryVolts: 25.3, batteryAmps: 7.6, efficiency: 85,
      },
      undefined,
      { soc: 40, tsMs: t0 }
    );
    expect(held.entry!.batterySoC).toBe(40);
    expect(held.entry!.extra.socHeld).toBe(true);

    const relocked = sanitizeIngestedLog(
      {
        timestamp: '2026-12-02T15:00:00Z', // 60 min later -> re-lock directly
        solarVolts: 355, solarAmps: 0.5, solarWatts: 177,
        inverterVolts: 120, inverterWatts: 107,
        batteryVolts: 28.6, batteryAmps: -1.4, batterySoC: 95, efficiency: 90,
      },
      undefined,
      { soc: 40, tsMs: t0 }
    );
    expect(relocked.entry!.batterySoC).toBe(95);
    expect(relocked.entry!.extra.socSmoothed).toBeUndefined();
  });

  it('uses Coulomb-counting + OCV-anchor hybrid SoC when capacityAh is provided', () => {
    const t0 = Date.parse('2026-12-06T12:00:00Z');
    // 100Ah bank discharging at +10A for 6 minutes = -1Ah = -1% SoC (from 80% -> ~79%)
    // even if raw voltage-lookup SoC spikes down to 50% under load sag.
    const res = sanitizeIngestedLog(
      {
        timestamp: '2026-12-06T12:06:00Z',
        solarVolts: 0, solarAmps: 0, solarWatts: 0,
        inverterVolts: 120, inverterWatts: 240,
        batteryVolts: 25.8, batteryAmps: 10, batterySoC: 50, efficiency: 88,
      },
      undefined,
      { soc: 80, tsMs: t0, capacityAh: 100, coulombicEff: 0.99 }
    );
    expect(res.entry!.batterySoC).toBeGreaterThan(75);
    expect(res.entry!.batterySoC).toBeLessThan(80);
    expect(res.entry!.extra.socSmoothed).toBe(true);
    expect(res.entry!.extra.socMethod).toBe('coulomb_ocv');
  });
});
