import { Bluetooth, Camera, ChevronRight, FlaskConical, Monitor, Zap } from 'lucide-react';
import type { AppScreen } from './BrandHeader';

type HomeViewProps = {
  onSelectScreen: (screen: AppScreen) => void;
};

const ROLES: Array<{
  id: AppScreen;
  title: string;
  body: string;
  cta: string;
  icon: typeof Camera;
  tint: string;
  testid: string;
}> = [
  {
    id: 'camera',
    title: 'iPhone Camera Sensor',
    body: 'Mount side-on at the net post. Calibrate the 2.74 m table, lock the 240 fps shutter, track dotted balls, and advertise telemetry over Bluetooth.',
    cta: 'Open Camera Mode',
    icon: Camera,
    tint: '#FF3B30',
    testid: 'role-camera-card',
  },
  {
    id: 'display',
    title: 'iPad Live Club Meter',
    body: 'Giant across-the-table Speed, Spin and Power cards, a Spin Axis dial, drill streaks, spoken callouts, shot history and CSV/JSON export.',
    cta: 'Open Live Meter',
    icon: Monitor,
    tint: '#007AFF',
    testid: 'role-display-card',
  },
  {
    id: 'lab',
    title: 'Physics & Video Lab',
    body: 'Verify 3D dot-tracking accuracy against synthetic ground-truth balls, upload slow-motion clips, and inspect or corrupt-test 20-byte BLE packets.',
    cta: 'Open Lab',
    icon: FlaskConical,
    tint: '#FF9500',
    testid: 'role-lab-card',
  },
];

export function HomeView({ onSelectScreen }: HomeViewProps) {
  return (
    <main className="mx-auto flex max-w-5xl flex-col gap-7 px-4 py-6 pb-[max(env(safe-area-inset-bottom),1.5rem)] sm:py-10">
      {/* Hero */}
      <section className="arena-card rounded-[18px] p-6 sm:p-9">
        <div className="flex flex-col items-start gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-4 md:max-w-2xl">
            <div className="flex items-center gap-3.5">
              <img
                src="/assets/aksmash-logo.jpg"
                alt="AKSmash official channel logo"
                data-testid="home-logo"
                className="h-14 w-14 rounded-[14px] object-cover shadow-sm sm:h-16 sm:w-16"
              />
              <div>
                <p className="ios-section-header">Local Club Telemetry</p>
                <h1 className="font-display text-[34px] font-bold leading-none tracking-tight text-[var(--color-text-primary)] sm:text-[40px]">
                  AK<span className="text-[var(--color-brand-red)]">Smash</span>
                </h1>
              </div>
            </div>

            <p className="text-[17px] leading-relaxed text-[var(--color-text-secondary)]">
              Turn your <strong className="font-semibold text-[var(--color-text-primary)]">iPhone 15+ (240 fps)</strong>{' '}
              into a side-on ball sensor and your{' '}
              <strong className="font-semibold text-[var(--color-text-primary)]">iPad</strong> into a giant Live Club
              Meter — speed, 3D dotted-ball spin and power, streamed over direct offline Bluetooth.
            </p>

            <div className="flex flex-wrap gap-2 text-[13px] font-medium text-[var(--color-text-secondary)]">
              <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-fill-secondary)] px-3 py-1.5">
                <Zap className="h-3.5 w-3.5 text-[#FF9500]" aria-hidden="true" />
                240 fps shutter lock
              </span>
              <span className="flex items-center gap-1.5 rounded-full bg-[var(--color-fill-secondary)] px-3 py-1.5">
                <Bluetooth className="h-3.5 w-3.5 text-[#007AFF]" aria-hidden="true" />
                Direct BLE · 20-byte CRC-8
              </span>
            </div>
          </div>

          <a
            href="https://www.youtube.com/@AKSmash"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-full bg-[var(--color-brand-red)] px-5 text-[15px] font-semibold text-white transition hover:bg-[var(--color-brand-red-dark)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-brand-red)]"
          >
            @AKSmash on YouTube
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* Role cards */}
      <section className="grid grid-cols-1 gap-4 md:grid-cols-3" aria-label="Choose device role">
        {ROLES.map(({ id, title, body, cta, icon: Icon, tint, testid }) => (
          <button
            key={id}
            type="button"
            onClick={() => onSelectScreen(id)}
            data-testid={testid}
            className="group flex min-h-[208px] cursor-pointer flex-col justify-between rounded-[16px] border p-5 text-left shadow-sm transition active:scale-[0.99] hover:-translate-y-0.5 hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2"
            style={{
              outlineColor: tint,
              borderColor: `${tint}33`,
              background: `linear-gradient(160deg, ${tint}16 0%, #FFFFFF 58%)`,
            }}
          >
            <div className="flex flex-col gap-3">
              <div
                className="flex h-11 w-11 items-center justify-center rounded-[12px] text-white shadow-sm"
                style={{ backgroundColor: tint }}
              >
                <Icon className="h-6 w-6" aria-hidden="true" />
              </div>
              <h2 className="font-display text-[20px] font-semibold tracking-tight text-[var(--color-text-primary)]">
                {title}
              </h2>
              <p className="text-[15px] leading-relaxed text-[var(--color-text-secondary)]">{body}</p>
            </div>
            <span
              className="mt-4 inline-flex items-center gap-1 text-[15px] font-semibold transition group-hover:translate-x-0.5"
              style={{ color: tint }}
            >
              {cta} <ChevronRight className="h-4 w-4" aria-hidden="true" />
            </span>
          </button>
        ))}
      </section>

      {/* Setup */}
      <section className="arena-card rounded-[16px] p-5">
        <h3 className="ios-section-header mb-3">Table-side setup</h3>
        <div className="grid gap-4 text-[15px] text-[var(--color-text-secondary)] md:grid-cols-3">
          {[
            {
              n: 1,
              tint: '#FF3B30',
              body: (
                <>
                  Place the <strong className="font-semibold text-[var(--color-text-primary)]">iPhone 15+</strong>{' '}
                  side-on ~1.8–2.2 m from the net, open{' '}
                  <strong className="font-semibold text-[var(--color-text-primary)]">Camera Mode</strong>, tap Left
                  Edge / Net Top / Right Edge, and start advertising.
                </>
              ),
            },
            {
              n: 2,
              tint: '#007AFF',
              body: (
                <>
                  Prop the <strong className="font-semibold text-[var(--color-text-primary)]">iPad</strong> beside the
                  table, open <strong className="font-semibold text-[var(--color-text-primary)]">Display Mode</strong>,
                  and tap Scan &amp; Connect to{' '}
                  <code className="rounded-md bg-[var(--color-fill-secondary)] px-1.5 py-0.5 text-[13px] text-[var(--color-text-primary)]">
                    AKSmash-Cam
                  </code>
                  .
                </>
              ),
            },
            {
              n: 3,
              tint: '#FF9500',
              body: (
                <>
                  Use Spinsight-style dotted 40 mm balls. Every stroke streams instantly in a 20-byte CRC-8 BLE packet
                  with live audio callouts.
                </>
              ),
            },
          ].map(({ n, tint, body }) => (
            <div key={n} className="flex gap-3">
              <span
                className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[14px] font-bold text-white"
                style={{ backgroundColor: tint }}
              >
                {n}
              </span>
              <p>{body}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}
