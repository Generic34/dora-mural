import React from 'react';

/**
 * Full-screen Messenger startup skeleton (pure subtle gray blocks, no text).
 * Shown while a persisted Matrix session restores so the screen never flashes white or shows an isolated spinner.
 */
export function MessengerStartupSkeleton() {
  return (
    <div
      aria-hidden="true"
      className="flex-1 flex flex-col min-h-0 bg-[#EEF3F8] dark:bg-[#0C1116] animate-pulse"
    >
      {/* Header skeleton */}
      <div className="shrink-0 dora-messenger-header border-b px-3.5 pt-3 pb-3 space-y-3">
        <div className="flex items-center justify-between">
          <div className="w-8 h-8 rounded-full bg-slate-300/60 dark:bg-slate-700/50" />
          <div className="h-4 w-28 rounded-full bg-slate-300/75 dark:bg-slate-700/65" />
          <div className="w-8 h-8 rounded-full bg-slate-300/60 dark:bg-slate-700/50" />
        </div>

        <div className="flex items-center gap-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-300/75 dark:bg-slate-700/65 shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div className="h-4 w-32 rounded-full bg-slate-300/80 dark:bg-slate-700/70" />
              <div className="h-3.5 w-16 rounded-full bg-slate-300/60 dark:bg-slate-700/55" />
            </div>
            <div className="h-3 w-44 rounded-full bg-slate-300/55 dark:bg-slate-700/45" />
          </div>
        </div>

        <div className="flex items-center gap-2">
          <div className="flex-1 h-10 rounded-full bg-white/80 dark:bg-[#141D26]" />
          <div className="w-10 h-10 rounded-full bg-white/80 dark:bg-[#141D26] shrink-0" />
        </div>
      </div>

      {/* Contact list rows skeleton */}
      <div className="flex-1 overflow-hidden px-3.5 py-3.5 space-y-4">
        <div className="h-14 rounded-2xl bg-slate-200/75 dark:bg-slate-800/60" />

        <div className="space-y-3 pt-1">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <div key={i} className="flex items-center gap-3 py-1">
              <div className="w-11 h-11 rounded-2xl bg-slate-200/90 dark:bg-slate-800/80 shrink-0" />
              <div className="flex-1 min-w-0 space-y-2">
                <div className="flex items-center justify-between gap-4">
                  <div
                    className="h-3.5 rounded-full bg-slate-200/90 dark:bg-slate-800/80"
                    style={{ width: `${52 + (i % 3) * 14}%` }}
                  />
                  <div className="h-2.5 w-9 rounded-full bg-slate-200/70 dark:bg-slate-800/60 shrink-0" />
                </div>
                <div
                  className="h-3 rounded-full bg-slate-200/65 dark:bg-slate-800/55"
                  style={{ width: `${40 + ((i + 1) % 3) * 16}%` }}
                />
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Bottom navigation bar skeleton */}
      <div className="shrink-0 h-16 border-t border-[#C4D0DD]/60 dark:border-[#24303C] bg-white/90 dark:bg-[#10171E] px-6 flex items-center justify-between">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="flex flex-col items-center gap-1.5">
            <div className="w-6 h-6 rounded-lg bg-slate-200/85 dark:bg-slate-800/75" />
            <div className="w-10 h-2 rounded-full bg-slate-200/65 dark:bg-slate-800/55" />
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Contact list skeleton shown inside ChatTab while the initial Matrix sync populates rooms.
 */
export function MessengerListSkeleton() {
  return (
    <div aria-hidden="true" className="px-3.5 py-2.5 space-y-3 animate-pulse">
      <div className="h-3.5 w-24 rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
      {[0, 1, 2, 3, 4, 5].map((i) => (
        <div key={i} className="flex items-center gap-3 py-1">
          <div className="w-11 h-11 rounded-2xl bg-slate-200/90 dark:bg-slate-800/80 shrink-0" />
          <div className="flex-1 min-w-0 space-y-2">
            <div className="flex items-center justify-between gap-3">
              <div
                className="h-3.5 rounded-full bg-slate-200/90 dark:bg-slate-800/80"
                style={{ width: `${48 + (i % 3) * 15}%` }}
              />
              <div className="h-2.5 w-10 rounded-full bg-slate-200/65 dark:bg-slate-800/55 shrink-0" />
            </div>
            <div
              className="h-3 rounded-full bg-slate-200/65 dark:bg-slate-800/55"
              style={{ width: `${38 + ((i + 1) % 3) * 18}%` }}
            />
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Mural feed skeleton cards (pure subtle gray blocks, no text).
 */
export function MuralFeedSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-3 animate-pulse">
      {[0, 1, 2].map((cardIdx) => (
        <div
          key={cardIdx}
          className="w-full bg-white dark:bg-[#151E27] rounded-2xl border border-[#CBD5E1]/70 dark:border-[#24303C] p-4 space-y-3"
        >
          {/* Author header */}
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-slate-200 dark:bg-slate-800 shrink-0" />
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="h-3.5 w-32 rounded-full bg-slate-200 dark:bg-slate-800" />
              <div className="h-2.5 w-24 rounded-full bg-slate-200/70 dark:bg-slate-800/65" />
            </div>
          </div>

          {/* Post body lines */}
          <div className="space-y-2">
            <div className="h-3.5 w-[94%] rounded-full bg-slate-200/85 dark:bg-slate-800/75" />
            <div className="h-3.5 w-[82%] rounded-full bg-slate-200/80 dark:bg-slate-800/70" />
            {cardIdx !== 1 && (
              <div className="h-3.5 w-[56%] rounded-full bg-slate-200/70 dark:bg-slate-800/60" />
            )}
          </div>

          {/* Media placeholder on second card */}
          {cardIdx === 1 && (
            <div className="w-full h-44 rounded-xl bg-slate-200/75 dark:bg-slate-800/65" />
          )}

          {/* Action footer */}
          <div className="pt-1 flex items-center justify-between">
            {[0, 1, 2, 3].map((btn) => (
              <div
                key={btn}
                className="h-5 w-11 rounded-full bg-slate-200/70 dark:bg-slate-800/60"
              />
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

/**
 * Chat room messages skeleton (pure subtle alternating bubble blocks, no text).
 */
export function ChatMessagesSkeleton() {
  return (
    <div aria-hidden="true" className="space-y-3 py-2 animate-pulse">
      <div className="flex justify-start">
        <div className="w-[62%] h-12 rounded-2xl rounded-tl-sm bg-slate-200/90 dark:bg-slate-800/75" />
      </div>
      <div className="flex justify-end">
        <div className="w-[54%] h-10 rounded-2xl rounded-tr-sm bg-slate-300/70 dark:bg-slate-700/65" />
      </div>
      <div className="flex justify-start">
        <div className="w-[74%] h-16 rounded-2xl rounded-tl-sm bg-slate-200/90 dark:bg-slate-800/75" />
      </div>
      <div className="flex justify-end">
        <div className="w-[46%] h-11 rounded-2xl rounded-tr-sm bg-slate-300/70 dark:bg-slate-700/65" />
      </div>
    </div>
  );
}
