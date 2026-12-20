import { Bluetooth, BluetoothConnected, Camera, FlaskConical, Home, Monitor } from 'lucide-react';
import type { BleConnectionState, SpeedUnit } from '../core/types';

export type AppScreen = 'home' | 'camera' | 'display' | 'lab';

type BrandHeaderProps = {
  screen: AppScreen;
  onNavigate: (screen: AppScreen) => void;
  bleState: BleConnectionState;
  peerName: string | null;
  speedUnit: SpeedUnit;
  onToggleUnit: () => void;
  isNative: boolean;
};

const BLE_BADGE_MAP: Record<BleConnectionState, { label: string; className: string }> = {
  idle: { label: 'BLE Idle', className: 'bg-slate-800 text-slate-300 border-slate-700' },
  advertising: { label: 'Advertising', className: 'bg-amber-500/15 text-amber-300 border-amber-500/40' },
  scanning: { label: 'Scanning', className: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40' },
  connecting: { label: 'Connecting', className: 'bg-cyan-500/15 text-cyan-300 border-cyan-500/40' },
  connected: { label: 'BLE Connected', className: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/40' },
  disconnected: { label: 'Disconnected', className: 'bg-slate-800 text-slate-300 border-slate-700' },
  error: { label: 'BLE Error', className: 'bg-red-500/15 text-red-300 border-red-500/40' },
};

export function BrandHeader({
  screen,
  onNavigate,
  bleState,
  peerName,
  speedUnit,
  onToggleUnit,
  isNative,
}: BrandHeaderProps) {
  const badge = BLE_BADGE_MAP[bleState];
  const navItems: Array<{ id: AppScreen; label: string; icon: typeof Home }> = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'camera', label: 'Camera', icon: Camera },
    { id: 'display', label: 'Display', icon: Monitor },
    { id: 'lab', label: 'Lab', icon: FlaskConical },
  ];

  return (
    <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#090D16]/95 pt-[env(safe-area-inset-top)] backdrop-blur-md phone-landscape:static">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2.5">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg pr-2 text-left transition hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-500"
          aria-label="AKSmash Home"
        >
          <img
            src="/assets/aksmash-logo.jpg"
            alt="AKSmash logo"
            className="h-9 w-9 rounded-full border border-red-500/50 object-cover"
          />
          <div className="leading-none">
            <span className="font-display block text-xl font-bold tracking-wider text-white">
              AK<span className="text-red-500">SMASH</span>
            </span>
            <span className="text-[11px] font-medium uppercase tracking-widest text-slate-400">
              {isNative ? 'iOS 240fps BLE' : 'Club Telemetry'}
            </span>
          </div>
        </button>

        <nav className="flex items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1" aria-label="Primary navigation">
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = screen === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                data-testid={`nav-${id}`}
                className={`flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg px-3 text-sm font-semibold transition focus-visible:outline-2 focus-visible:outline-red-500 ${
                  active
                    ? 'bg-red-600 text-white shadow-sm'
                    : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
                <span className="hidden sm:inline">{label}</span>
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-2">
          <div
            data-testid="ble-status-pill"
            className={`flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold tracking-wide ${badge.className}`}
          >
            {bleState === 'connected' ? (
              <BluetoothConnected className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <Bluetooth className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{bleState === 'connected' && peerName ? peerName : badge.label}</span>
          </div>

          <button
            type="button"
            onClick={onToggleUnit}
            data-testid="unit-toggle-btn"
            className="flex min-h-[40px] min-w-[68px] cursor-pointer items-center justify-center rounded-lg border border-slate-700 bg-slate-800/90 px-3 text-xs font-bold uppercase tracking-wider text-slate-100 transition hover:border-red-500/60 hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-red-500"
            aria-label={`Switch speed unit from ${speedUnit}`}
          >
            {speedUnit === 'kmh' ? 'km/h' : 'mph'}
          </button>
        </div>
      </div>
    </header>
  );
}
