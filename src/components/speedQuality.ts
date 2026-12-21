import type { SpeedQuality } from '../core/types';

/** How a speed's quality is worded, and the colours of its pill. */
export const SPEED_QUALITY: Record<SpeedQuality, { label: string; pill: string }> = {
  high: { label: 'High', pill: 'bg-white text-[#1B6E2F]' },
  medium: { label: 'Fair', pill: 'bg-white text-[#8A4B00]' },
  low: { label: 'Low', pill: 'bg-white text-[#B00020]' },
};
