import type { SpinType } from '../core/types';

type SpinAxisDialProps = {
  spinAxisDeg: number;
  spinRps: number;
  spinType: SpinType;
  /** False when the dots could not be read: the dial then shows no axis rather than a made-up one. */
  readable?: boolean;
  size?: number;
};

const SPIN_COLOR: Record<SpinType, string> = {
  topspin: '#007AFF',
  backspin: '#FF9500',
  sidespin: '#5856D6',
  mixed: '#FF2D55',
  'no-spin': '#8E8E93',
};

export function SpinAxisDial({ spinAxisDeg, spinRps, spinType, readable = true, size = 148 }: SpinAxisDialProps) {
  const accent = readable ? SPIN_COLOR[spinType] : SPIN_COLOR['no-spin'];
  const center = size / 2;
  const r = size * 0.36;
  const rad = (spinAxisDeg * Math.PI) / 180;
  // Arrow shows axis orientation (0° = straight up/topspin, 180° = down/backspin, ±90° = left/right sidespin)
  const tipX = center + Math.sin(rad) * (r + 12);
  const tipY = center - Math.cos(rad) * (r + 12);
  const tailX = center - Math.sin(rad) * (r + 8);
  const tailY = center + Math.cos(rad) * (r + 8);

  return (
    <div className="flex flex-col items-center gap-1" data-testid="spin-axis-dial">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={
          readable
            ? `Spin axis ${spinAxisDeg.toFixed(0)} degrees, ${spinType}, ${spinRps.toFixed(1)} revs per second`
            : 'Spin not readable'
        }
      >
        <defs>
          <radialGradient id="ballGrad" cx="38%" cy="32%" r="68%">
            <stop offset="0%" stopColor="#F8FAFC" />
            <stop offset="68%" stopColor="#CBD5E1" />
            <stop offset="100%" stopColor="#475569" />
          </radialGradient>
        </defs>

        {/* Outer degree ring */}
        <circle cx={center} cy={center} r={r + 14} fill="none" stroke="rgba(60,60,67,0.2)" strokeWidth="1.5" strokeDasharray="3 4" />
        {/* Spin direction arc */}
        {readable && (
          <circle
            cx={center}
            cy={center}
            r={r + 6}
            fill="none"
            stroke={accent}
            strokeWidth="3"
            strokeOpacity={spinRps < 8 ? 0.25 : 0.85}
            strokeDasharray={`${Math.min(180, Math.max(25, spinRps * 1.4))} 360`}
            transform={`rotate(${spinAxisDeg - 90} ${center} ${center})`}
          />
        )}

        {/* 40mm dotted ball sphere */}
        <circle cx={center} cy={center} r={r} fill="url(#ballGrad)" />
        {/* Spinsight-style reference dots */}
        <circle cx={center - r * 0.35} cy={center - r * 0.25} r={r * 0.11} fill="#0F172A" />
        <circle cx={center + r * 0.3} cy={center - r * 0.3} r={r * 0.1} fill="#0F172A" />
        <circle cx={center + r * 0.1} cy={center + r * 0.1} r={r * 0.12} fill="#0F172A" />
        <circle cx={center - r * 0.28} cy={center + r * 0.38} r={r * 0.09} fill="#0F172A" />
        <circle cx={center + r * 0.42} cy={center + r * 0.25} r={r * 0.08} fill="#0F172A" />

        {/* Axis orientation line */}
        {readable && (
          <>
            <line
              x1={tailX}
              y1={tailY}
              x2={tipX}
              y2={tipY}
              stroke={accent}
              strokeWidth="3"
              strokeLinecap="round"
            />
            <circle cx={tipX} cy={tipY} r="4.5" fill={accent} />
          </>
        )}

        {/* Cardinal labels */}
        <text x={center} y={10} textAnchor="middle" fill="#8A8A8E" fontSize="9" fontWeight="700">TOP</text>
        <text x={center} y={size - 3} textAnchor="middle" fill="#8A8A8E" fontSize="9" fontWeight="700">BACK</text>
      </svg>
      <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider">
        {readable ? (
          <span className="rounded-md px-2 py-0.5 text-white" style={{ backgroundColor: accent }}>
            {spinType}
          </span>
        ) : (
          <span className="rounded-md bg-[var(--color-fill-secondary)] px-2 py-0.5 text-[var(--color-text-secondary)]">
            Not readable
          </span>
        )}
        {readable && <span className="tabular-nums text-[var(--color-text-secondary)]">{spinAxisDeg.toFixed(0)}°</span>}
      </div>
    </div>
  );
}
