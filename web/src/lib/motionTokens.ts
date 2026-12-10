/** Motion system tokens (GPU-composited transform & opacity only). */
export const motionTokens = {
  duration: {
    fast: 0.16,
    normal: 0.26,
    slow: 0.42,
  },
  easing: {
    smooth: [0.22, 1, 0.36, 1] as [number, number, number, number],
    sharp: [0.4, 0, 0.2, 1] as [number, number, number, number],
  },
  distance: {
    sm: 6,
    md: 12,
    lg: 20,
  },
} as const;
