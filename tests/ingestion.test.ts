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
});
