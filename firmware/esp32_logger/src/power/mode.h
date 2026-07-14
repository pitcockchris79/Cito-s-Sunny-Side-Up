/**
 * =============================================================================
 *  Sunny Side Up — Operating mode selection (compile-time)
 * =============================================================================
 *
 *  Valid SSU_MODE values:
 *    0 = MODE_GRID_TIE        — AC grid metrics (V_grid, I_grid, W_grid)
 *    1 = MODE_OFFGRID_INVERTER— Off-grid inverter (V_batt, I_batt, W_inv)
 *    2 = MODE_DC_BUS          — Hybrid SMHA-4KW-U (DC bus primary)
 *    3 = MODE_THREE_PHASE     — Three-phase grid-tie (3× CT clamps)
 *
 *  All raw sensor data is always collected.  Mode only changes which
 *  derived values are reported in the telemetry JSON.
 */
#ifndef SSU_MODE_H
#define SSU_MODE_H

// --- Mode enum values (must match config.h SSU_MODE) --------------------------
#define MODE_GRID_TIE          0
#define MODE_OFFGRID_INVERTER  1
#define MODE_DC_BUS            2
#define MODE_THREE_PHASE       3

// Derive the current mode from SSU_MODE compile-time flag
#ifndef SSU_MODE
#define SSU_MODE MODE_DC_BUS
#endif

/**
 * Returns true when the given mode is three-phase.
 * In three-phase mode, the power object uses three separate CT channels.
 */
static inline bool IS_THREE_PHASE() {
    return SSU_MODE == MODE_THREE_PHASE;
}

#endif // SSU_MODE_H
