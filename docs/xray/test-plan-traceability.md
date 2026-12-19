# AKSmash — Jira Cloud & Xray Test Plan & Traceability Matrix

**Xray Test Plan:** `AKS-TP-1` (AKSmash v1.0 Club Release)  
**Xray Test Execution:** `AKS-TE-1` (Automated Windows Verification — Vitest + Playwright)  
**Application:** AKSmash (`com.aksmash.tracker`)

## Traceability Matrix

| Jira Key | Xray Test Type | Requirement / Feature | Automated Test File | BDD Scenario Summary |
|----------|----------------|-----------------------|---------------------|----------------------|
| `AKS-1` | Automated (Unit) | ITTF 2.74 m 3-point table calibration & tilt correction | `tests/unit/calibration.test.ts` | **Given** left/net/right pixels, **When** calibrated, **Then** scale matches ITTF 2.74 m and rejects degenerate edges |
| `AKS-2` | Automated (Unit) | Ball speed, launch angle & net clearance physics | `tests/unit/ballPhysics.test.ts` | **Given** trajectory frames, **When** solved, **Then** speed matches ground truth within ±1 km/h |
| `AKS-3` | Automated (Unit) | 3D hemisphere dot-tracking spin solver & power index | `tests/unit/ballPhysics.test.ts` | **Given** rotating dotted ball frames (0/45/60/75/110 rps), **When** solved, **Then** spin rate matches within ±5% & classifies axis |
| `AKS-4` | Automated (Unit) | 20-byte Big-Endian BLE binary codec + CRC-8-CCITT | `tests/unit/bleCodec.test.ts` | **Given** ShotTelemetry, **When** encoded/decoded, **Then** all fields round-trip & corrupted CRC throws |
| `AKS-5` | Automated (Unit) | Synthetic dotted-ball RGBA renderer & pixel frame tracker | `tests/unit/frameTracker.test.ts` | **Given** rendered pixel buffers at 240 fps, **When** tracked, **Then** speed & spin match ground truth within ±10% |
| `AKS-6` | Automated (Unit) | Session statistics, drill targets, CSV/JSON export, voice callout | `tests/unit/sessionStore.test.ts` | **Given** shot history, **When** aggregated/exported/evaluated, **Then** stats, streaks & exports match |
| `AKS-7` | Automated (Unit) | Capacitor bridge & binary BroadcastChannel BLE loopback | `tests/unit/aksmashBridge.test.ts` | **Given** Camera & Display transports, **When** paired, **Then** binary shots & commands sync and bad CRC drops |
| `AKS-8` | Automated (E2E) | Branded AKSmash Home screen & logo integrity | `tests/e2e/aksmash-core.spec.ts` | **Given** user lands on app, **When** loaded, **Then** `@AKSmash` logo loads & all 3 role cards navigate |
| `AKS-9` | Automated (E2E) | iPad Live Club Meter (`1024×768`) telemetry, unit toggle, drill streak, exports | `tests/e2e/aksmash-core.spec.ts` | **Given** Display mode, **When** shots arrive, **Then** hero cards, dial, streak, km/h↔mph & exports work |
| `AKS-10` | Automated (E2E) | iPhone Camera Sensor (`393×852`) calibration, FPS/shutter & capture | `tests/e2e/aksmash-core.spec.ts` | **Given** Camera mode, **When** user adjusts calibration & shutter, **Then** px/m updates & capture activates |
| `AKS-11` | Automated (E2E) | Live 2-device sync (Camera tab ↔ iPad Display tab) over binary BLE codec | `tests/e2e/aksmash-two-device-sync.spec.ts` | **Given** 2 browser contexts paired, **When** Camera fires shot, **Then** Display updates live & remote Reset clears both |
| `AKS-12` | Automated (E2E) | Physics Lab pixel accuracy & BLE Hex/CRC corruption rejection | `tests/e2e/aksmash-lab-and-responsive.spec.ts` | **Given** Lab mode, **When** running tracker & corrupting a byte, **Then** accuracy table & CRC error display |
