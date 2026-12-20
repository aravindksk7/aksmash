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
  idle: { label: 'BLE Idle', className: 'bg-[var(--color-fill-secondary)] text-[var(--color-text-secondary)]' },
  advertising: { label: 'Advertising', className: 'bg-[#FF9500]/15 text-[#C76E00]' },
  scanning: { label: 'Scanning', className: 'bg-[#007AFF]/15 text-[#007AFF]' },
  connecting: { label: 'Connecting', className: 'bg-[#007AFF]/15 text-[#007AFF]' },
  connected: { label: 'Connected', className: 'bg-[#34C759]/15 text-[#248A3D]' },
  disconnected: { label: 'Disconnected', className: 'bg-[var(--color-fill-secondary)] text-[var(--color-text-secondary)]' },
  error: { label: 'BLE Error', className: 'bg-[#FF3B30]/15 text-[#D70015]' },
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
    <header className="sticky top-0 z-30 border-b border-[var(--color-separator)] bg-[var(--color-material-bar)] pt-[env(safe-area-inset-top)] backdrop-blur-xl backdrop-saturate-150 phone-landscape:static">
      <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-2">
        <button
          type="button"
          onClick={() => onNavigate('home')}
          className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-xl pr-2 text-left transition hover:opacity-80 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-red)]"
          aria-label="AKSmash Home"
        >
          <img
            src="/assets/aksmash-logo.jpg"
            alt="AKSmash logo"
            className="h-9 w-9 rounded-[10px] object-cover shadow-sm"
          />
          <div className="leading-tight">
            <span className="font-display block text-[17px] font-semibold tracking-tight text-[var(--color-text-primary)]">
              AK<span className="text-[var(--color-brand-red)]">Smash</span>
            </span>
            <span className="text-[12px] font-medium text-[var(--color-text-secondary)]">
              {isNative ? '240 fps · BLE' : 'Club Telemetry'}
            </span>
          </div>
        </button>

        <nav
          className="flex items-center gap-0.5 rounded-[11px] bg-[var(--color-fill-tertiary)] p-0.5"
          aria-label="Primary navigation"
        >
          {navItems.map(({ id, label, icon: Icon }) => {
            const active = screen === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                data-testid={`nav-${id}`}
                aria-current={active ? 'page' : undefined}
                className={`flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-[9px] px-3 text-[14px] font-medium transition focus-visible:outline-2 focus-visible:outline-[var(--color-brand-red)] ${
                  active
                    ? 'bg-white text-[var(--color-text-primary)] shadow-sm'
                    : 'text-[var(--color-text-secondary)] hover:text-[var(--color-text-primary)]'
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
            className={`flex min-h-[32px] items-center gap-1.5 rounded-full px-3 text-[13px] font-medium ${badge.className}`}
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
            className="flex min-h-[38px] min-w-[64px] cursor-pointer items-center justify-center rounded-[9px] bg-[var(--color-fill-secondary)] px-3 text-[14px] font-semibold text-[var(--color-text-primary)] transition hover:bg-[var(--color-fill-tertiary)] focus-visible:outline-2 focus-visible:outline-[var(--color-brand-red)]"
            aria-label={`Switch speed unit from ${speedUnit}`}
          >
            {speedUnit === 'kmh' ? 'km/h' : 'mph'}
          </button>
        </div>
      </div>
    </header>
  );
}
