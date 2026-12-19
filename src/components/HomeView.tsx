import { Bluetooth, Camera, ChevronRight, FlaskConical, Monitor, ShieldCheck, Zap } from 'lucide-react';
import type { AppScreen } from './BrandHeader';

type HomeViewProps = {
  onSelectScreen: (screen: AppScreen) => void;
};

export function HomeView({ onSelectScreen }: HomeViewProps) {
  return (
    <main className="mx-auto flex max-w-6xl flex-col gap-8 px-4 py-8 sm:py-12">
      {/* Hero section */}
      <section className="arena-card relative overflow-hidden rounded-3xl p-6 sm:p-10">
        <div className="pointer-events-none absolute -right-24 -top-24 h-72 w-72 rounded-full bg-red-600/15 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-12 h-64 w-64 rounded-full bg-cyan-500/10 blur-3xl" />

        <div className="relative flex flex-col items-start gap-6 md:flex-row md:items-center md:justify-between">
          <div className="flex flex-col gap-4 md:max-w-2xl">
            <div className="flex items-center gap-3">
              <img
                src="/assets/aksmash-logo.jpg"
                alt="AKSmash official channel logo"
                data-testid="home-logo"
                className="h-16 w-16 rounded-2xl border-2 border-red-500/60 object-cover shadow-lg shadow-red-900/40 sm:h-20 sm:w-20"
              />
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.22em] text-red-400">
                  Local Club Telemetry System
                </p>
                <h1 className="font-display text-4xl font-bold tracking-wide text-white sm:text-6xl">
                  AK<span className="text-red-500">SMASH</span>
                </h1>
              </div>
            </div>

            <p className="text-base leading-relaxed text-slate-300 sm:text-lg">
              Turn your <strong className="text-white">iPhone 15+ (240 fps)</strong> into a side-on ball sensor
              and your <strong className="text-white">iPad</strong> into a giant Live Club Meter—tracking speed,
              3D dotted-ball spin, and power over direct offline Bluetooth. No club Wi-Fi or App Store required.
            </p>

            <div className="flex flex-wrap gap-2 text-xs font-semibold text-slate-300">
              <span className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1.5">
                <Zap className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                240 fps Fast-Shutter Lock
              </span>
              <span className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1.5">
                <Bluetooth className="h-3.5 w-3.5 text-cyan-400" aria-hidden="true" />
                Direct BLE 20-Byte CRC-8
              </span>
              <span className="flex items-center gap-1.5 rounded-full border border-slate-700 bg-slate-900/80 px-3 py-1.5">
                <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
                $0 SideStore / Sideloadly
              </span>
            </div>
          </div>

          <a
            href="https://www.youtube.com/@AKSmash"
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-red-500/40 bg-red-600/15 px-4 py-2.5 text-sm font-semibold text-red-200 transition hover:bg-red-600/25 focus-visible:outline-2 focus-visible:outline-red-500"
          >
            @AKSmash YouTube Channel
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </a>
        </div>
      </section>

      {/* Role Cards */}
      <section className="grid gap-5 md:grid-cols-3" aria-label="Choose device role">
        <button
          type="button"
          onClick={() => onSelectScreen('camera')}
          data-testid="role-camera-card"
          className="arena-card group flex min-h-[210px] cursor-pointer flex-col justify-between rounded-2xl p-6 text-left transition hover:border-red-500/60 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-red-500"
        >
          <div className="flex flex-col gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-red-600/20 text-red-400">
              <Camera className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-white">
              iPhone Camera Sensor
            </h2>
            <p className="text-sm leading-relaxed text-slate-300">
              Mount side-on at the net post. Calibrate the 2.74 m table, lock 240 fps shutter speed, track dotted
              balls, and advertise telemetry over Bluetooth.
            </p>
          </div>
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-red-400 transition group-hover:translate-x-1">
            Open Camera Mode <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectScreen('display')}
          data-testid="role-display-card"
          className="arena-card group flex min-h-[210px] cursor-pointer flex-col justify-between rounded-2xl p-6 text-left transition hover:border-cyan-500/60 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-cyan-500"
        >
          <div className="flex flex-col gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/20 text-cyan-400">
              <Monitor className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-white">
              iPad Live Club Meter
            </h2>
            <p className="text-sm leading-relaxed text-slate-300">
              Giant across-the-table Speed, Spin, and Power cards, Spin Axis Dial, drill target streaks, spoken
              callouts, shot history, and CSV/JSON export.
            </p>
          </div>
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-cyan-400 transition group-hover:translate-x-1">
            Open Live Meter <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectScreen('lab')}
          data-testid="role-lab-card"
          className="arena-card group flex min-h-[210px] cursor-pointer flex-col justify-between rounded-2xl p-6 text-left transition hover:border-amber-500/60 hover:bg-slate-900 focus-visible:outline-2 focus-visible:outline-amber-500"
        >
          <div className="flex flex-col gap-3">
            <div className="flex h-12 w-12 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
              <FlaskConical className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="font-display text-2xl font-bold tracking-wide text-white">
              Physics &amp; Video Lab
            </h2>
            <p className="text-sm leading-relaxed text-slate-300">
              Verify 3D dot-tracking accuracy against synthetic ground-truth balls, upload slow-motion video clips,
              and inspect/corrupt-test 20-byte BLE packets.
            </p>
          </div>
          <span className="mt-4 inline-flex items-center gap-1 text-sm font-bold text-amber-400 transition group-hover:translate-x-1">
            Open Lab <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </span>
        </button>
      </section>

      {/* Quick 2-Device Setup Strip */}
      <section className="arena-card rounded-2xl p-5">
        <h3 className="font-display mb-3 text-lg font-bold uppercase tracking-wider text-slate-200">
          3-Step Table-Side Setup
        </h3>
        <div className="grid gap-4 text-sm text-slate-300 md:grid-cols-3">
          <div className="flex gap-3">
            <span className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-red-600 font-bold text-white">
              1
            </span>
            <p>
              Place <strong className="text-white">iPhone 15+</strong> side-on ~1.8–2.2 m from the net, open{' '}
              <strong className="text-white">Camera Mode</strong>, tap Left Edge / Net Top / Right Edge, and start advertising.
            </p>
          </div>
          <div className="flex gap-3">
            <span className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-cyan-600 font-bold text-white">
              2
            </span>
            <p>
              Prop the <strong className="text-white">iPad</strong> beside the table, open{' '}
              <strong className="text-white">Display Mode</strong>, tap Scan &amp; Connect to{' '}
              <code className="rounded bg-slate-800 px-1.5 py-0.5 text-cyan-300">AKSmash-Cam</code>.
            </p>
          </div>
          <div className="flex gap-3">
            <span className="font-display flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-600 font-bold text-white">
              3
            </span>
            <p>
              Use Spinsight-style dotted 40 mm balls. Every stroke streams instantly in a 20-byte CRC-8 BLE packet
              with live audio callouts.
            </p>
          </div>
        </div>
      </section>
    </main>
  );
}
