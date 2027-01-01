import React, { useState } from 'react';

const ORGANIZING_PHRASES = [
  'Só um minutinho. Estamos organizando a bagunça.',
  'Calma aí, estamos colocando tudo no lugar.',
  'Já vai! Só dando aquela ajeitada na casa.',
  'Um segundinho, empilhando as últimas caixas.',
  'Quase pronto, só falta guardar a última coisa.',
] as const;

interface OrganizingLoaderProps {
  className?: string;
  compact?: boolean;
  /** Optional override for text color on dark/overlay surfaces (defaults to subtle theme-aware ink) */
  tone?: 'default' | 'light';
}

/**
 * Minimalist borderless, cardless loading indicator integrated directly onto the screen background.
 * Renders the 3 stacking line-art boxes (78px wide, stroke-width 1.5) and one randomly selected phrase.
 */
export function OrganizingLoader({
  className = '',
  compact = false,
  tone = 'default',
}: OrganizingLoaderProps) {
  const [phrase] = useState<string>(
    () => ORGANIZING_PHRASES[Math.floor(Math.random() * ORGANIZING_PHRASES.length)]
  );

  const colorClasses =
    tone === 'light'
      ? 'text-white/80'
      : 'text-slate-500 dark:text-slate-400';

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center text-center select-none bg-transparent border-0 shadow-none ${
        compact ? 'py-7 px-4' : 'py-14 px-6'
      } ${colorClasses} ${className}`}
    >
      <svg
        viewBox="0 0 120 96"
        width={compact ? 72 : 80}
        height={compact ? 58 : 64}
        fill="none"
        stroke="currentColor"
        strokeWidth={1.5}
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
        className="organizing-loader-svg overflow-visible shrink-0"
      >
        <g className="dora-box-1">
          <rect x="32" y="56" width="26" height="24" rx="2.5" />
          <path d="M 41 56 L 41 62 L 49 62 L 49 56" />
        </g>
        <g className="dora-box-2">
          <rect x="62" y="56" width="26" height="24" rx="2.5" />
          <path d="M 71 56 L 71 62 L 79 62 L 79 56" />
        </g>
        <g className="dora-box-3">
          <rect x="47" y="32" width="26" height="24" rx="2.5" />
          <path d="M 56 32 L 56 38 L 64 38 L 64 32" />
        </g>
      </svg>

      <p
        className={`mt-2.5 max-w-[260px] text-[0.8125rem] font-normal leading-snug tracking-[-0.005em] ${
          tone === 'light'
            ? 'text-white/75'
            : 'text-slate-500 dark:text-slate-400'
        }`}
      >
        {phrase}
      </p>
    </div>
  );
}
