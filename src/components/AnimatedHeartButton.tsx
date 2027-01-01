import React, { useEffect, useId, useRef, useState } from 'react';

interface AnimatedHeartButtonProps {
  liked: boolean;
  count?: number;
  /** Optional formatted count label (e.g. "1,2 mil"); when omitted, renders numeric `count` if > 0 */
  countLabel?: string;
  /** Always show count even when 0 */
  alwaysShowCount?: boolean;
  onToggle: (e: React.MouseEvent<HTMLButtonElement>) => void;
  ariaLabel?: string;
  /** Icon size in px (defaults to 20px for clean proportional action-bar fit) */
  size?: number;
  /** Horizontal (action bars) or vertical (Fluxo right rail) */
  layout?: 'horizontal' | 'vertical';
  /** Active color class when liked */
  activeColorClass?: string;
  /** Inactive color class when not liked */
  inactiveColorClass?: string;
  /** Extra classes for the count text */
  countClassName?: string;
  /** Extra classes for the button wrapper (remains borderless & transparent) */
  className?: string;
  disabled?: boolean;
}

const HEART_PATH =
  'M19 14c1.49-1.46 3-3.21 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.76 0-3 .5-4.5 2-1.5-1.5-2.74-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4.05 3 5.5l7 7Z';

function triggerLikeHaptic(): void {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const capHaptics = (window as any)?.Capacitor?.Plugins?.Haptics;
    if (capHaptics && typeof capHaptics.impact === 'function') {
      void capHaptics.impact({ style: 'LIGHT' }).catch(() => {});
    }
  } catch {
    // Fall back to standard Web Vibration API
  }
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate([12, 40, 18]);
    }
  } catch {
    // Vibration unsupported or blocked
  }
}

/**
 * Borderless, transparent animated heart button:
 * - Zero box, zero border, zero pill, zero background around the button
 * - Rising red liquid wave fill, lub-dub pulse, expanding heart echo, and haptic vibration
 *   happen exclusively on the heart symbol
 * - Counter stays cleanly aligned beside (or below) the heart
 */
export function AnimatedHeartButton({
  liked,
  count = 0,
  countLabel,
  alwaysShowCount = false,
  onToggle,
  ariaLabel = 'Curtir',
  size = 20,
  layout = 'horizontal',
  activeColorClass = 'text-rose-600 dark:text-rose-400',
  inactiveColorClass = 'text-slate-600 dark:text-slate-400 hover:text-rose-600',
  countClassName = 'text-[0.8125rem] font-semibold tabular-nums',
  className = '',
  disabled = false,
}: AnimatedHeartButtonProps) {
  const heartClipId = useId();
  const prevLikedRef = useRef<boolean>(Boolean(liked));
  const [animTick, setAnimTick] = useState(0);
  const [isAnimating, setIsAnimating] = useState(false);

  useEffect(() => {
    const nowLiked = Boolean(liked);
    if (!prevLikedRef.current && nowLiked) {
      setAnimTick((n) => n + 1);
      setIsAnimating(true);
      const timer = window.setTimeout(() => setIsAnimating(false), 720);
      prevLikedRef.current = nowLiked;
      return () => window.clearTimeout(timer);
    }
    if (!nowLiked) {
      setIsAnimating(false);
    }
    prevLikedRef.current = nowLiked;
  }, [liked]);

  const handleClick = (e: React.MouseEvent<HTMLButtonElement>) => {
    e.stopPropagation();
    if (disabled) return;
    if (!liked) {
      triggerLikeHaptic();
    }
    onToggle(e);
  };

  const displayCount =
    countLabel !== undefined
      ? countLabel
      : alwaysShowCount || count > 0
        ? String(count)
        : null;

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={handleClick}
      aria-label={ariaLabel}
      aria-pressed={Boolean(liked)}
      className={`bg-transparent border-0 shadow-none p-0 outline-none focus-visible:outline-none inline-flex items-center justify-center transition-colors disabled:opacity-50 ${
        layout === 'vertical' ? 'flex-col gap-1' : 'flex-row gap-1'
      } ${liked ? activeColorClass : inactiveColorClass} ${className}`}
    >
      <span
        className="relative inline-flex items-center justify-center shrink-0"
        style={{ width: size, height: size }}
      >
        <svg
          viewBox="0 0 24 24"
          width={size}
          height={size}
          fill="none"
          aria-hidden="true"
          className="overflow-visible shrink-0"
        >
          <defs>
            <clipPath id={heartClipId}>
              <path d={HEART_PATH} />
            </clipPath>
          </defs>

          {isAnimating && (
            <path
              key={`echo-${animTick}`}
              d={HEART_PATH}
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
              className="dora-heart-echo pointer-events-none"
            />
          )}

          <g className={isAnimating ? 'dora-heart-lubdub' : ''}>
            <g clipPath={`url(#${heartClipId})`}>
              <g className={`dora-liquid-level ${liked ? 'is-liked' : ''}`}>
                <path
                  d="M -24 4 Q -18 1 -12 4 T 0 4 T 12 4 T 24 4 T 36 4 T 48 4 L 48 32 L -24 32 Z"
                  fill="currentColor"
                  className={isAnimating ? 'dora-wave-slosh' : ''}
                />
              </g>
            </g>

            <path
              d={HEART_PATH}
              stroke="currentColor"
              strokeWidth="1.95"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </g>
        </svg>
      </span>
      {displayCount !== null && (
        <span className={countClassName}>{displayCount}</span>
      )}
    </button>
  );
}
