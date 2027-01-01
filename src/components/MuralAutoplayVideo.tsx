import React, { useEffect, useId, useRef, useState } from 'react';
import Hls from 'hls.js';
import { Volume2, VolumeX } from 'lucide-react';
import { isSafeHttpUrl } from '../utils/safeHtml';

// Single-active-video coordinator so at most ONE video card plays autoplay at a time,
// while smoothly handing off playback to the next visible video when scrolling.
let currentActiveAutoplayId: string | null = null;
const visibleAutoplayIds = new Set<string>();
const autoplayListeners = new Set<(activeId: string | null) => void>();

function notifyAutoplayListeners() {
  for (const listener of autoplayListeners) {
    listener(currentActiveAutoplayId);
  }
}

function claimAutoplaySlot(id: string) {
  visibleAutoplayIds.add(id);
  currentActiveAutoplayId = id;
  notifyAutoplayListeners();
}

function releaseAutoplaySlot(id: string) {
  visibleAutoplayIds.delete(id);
  if (currentActiveAutoplayId !== id) return;
  const nextVisible = visibleAutoplayIds.values().next().value ?? null;
  currentActiveAutoplayId = nextVisible;
  notifyAutoplayListeners();
}

function prepareMutedAttributes(videoEl: HTMLVideoElement, wantMuted: boolean) {
  videoEl.defaultMuted = true;
  videoEl.muted = wantMuted;
  videoEl.playsInline = true;
  videoEl.setAttribute('playsinline', '');
  videoEl.setAttribute('webkit-playsinline', '');
  if (wantMuted) {
    videoEl.setAttribute('muted', '');
  } else {
    videoEl.removeAttribute('muted');
  }
}

function safePlayVideo(videoEl: HTMLVideoElement, wantMuted: boolean, onForcedMute?: () => void) {
  prepareMutedAttributes(videoEl, wantMuted);
  const promise = videoEl.play();
  if (promise && typeof promise.catch === 'function') {
    promise.catch(() => {
      prepareMutedAttributes(videoEl, true);
      onForcedMute?.();
      void videoEl.play().catch(() => {});
    });
  }
}

interface MuralDirectAutoplayVideoProps {
  src: string;
  poster?: string;
  className?: string;
}

/**
 * Muted viewport-autoplay player for direct Mastodon video/HLS attachments in the Mural.
 * Hides poster image cleanly if missing or failed (never showing broken image icons).
 */
export const MuralDirectAutoplayVideo: React.FC<MuralDirectAutoplayVideoProps> = ({
  src,
  poster,
  className = 'w-full max-h-[380px] rounded-xl bg-black object-cover',
}) => {
  const playerId = useId();
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoElRef = useRef<HTMLVideoElement | null>(null);
  const hlsRef = useRef<Hls | null>(null);

  const [isNearViewport, setIsNearViewport] = useState(false);
  const [isVisible, setIsVisible] = useState(false);
  const [isSlotOwner, setIsSlotOwner] = useState(
    () => currentActiveAutoplayId === playerId
  );
  const [posterFailed, setPosterFailed] = useState(false);
  const [hasRenderedFrame, setHasRenderedFrame] = useState(false);
  const [isMuted, setIsMuted] = useState(true);

  const safePoster = !posterFailed ? isSafeHttpUrl(poster) || undefined : undefined;

  const shouldPlay = isVisible && isSlotOwner;
  const shouldPlayRef = useRef(shouldPlay);
  shouldPlayRef.current = shouldPlay;
  const isMutedRef = useRef(isMuted);
  isMutedRef.current = isMuted;

  useEffect(() => {
    const listener = (activeId: string | null) => {
      setIsSlotOwner(activeId === playerId);
    };
    autoplayListeners.add(listener);
    return () => {
      autoplayListeners.delete(listener);
      releaseAutoplaySlot(playerId);
    };
  }, [playerId]);

  useEffect(() => {
    setHasRenderedFrame(false);
    setPosterFailed(false);
  }, [src, poster]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const prewarm = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting) setIsNearViewport(true);
      },
      { rootMargin: '350px 0px', threshold: 0 }
    );
    prewarm.observe(el);
    return () => prewarm.disconnect();
  }, []);

  useEffect(() => {
    const videoEl = videoElRef.current;
    if (!videoEl) return;
    prepareMutedAttributes(videoEl, true);
  }, []);

  useEffect(() => {
    const el = containerRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[entries.length - 1];
        if (!entry) return;
        const visible = entry.isIntersecting && entry.intersectionRatio >= 0.5;
        setIsVisible(visible);
        if (visible) {
          setIsNearViewport(true);
          claimAutoplaySlot(playerId);
        } else {
          releaseAutoplaySlot(playerId);
        }
      },
      { threshold: [0, 0.5, 1] }
    );
    observer.observe(el);
    return () => {
      observer.disconnect();
      releaseAutoplaySlot(playerId);
    };
  }, [playerId]);

  useEffect(() => {
    const videoEl = videoElRef.current;
    if (!videoEl || !isNearViewport || !src) return;

    let cancelled = false;
    let hlsInstance: Hls | null = null;
    setHasRenderedFrame(false);
    if (hlsRef.current) {
      hlsRef.current.destroy();
      hlsRef.current = null;
    }

    prepareMutedAttributes(videoEl, isMutedRef.current);

    const tryPlayIfVisible = () => {
      if (cancelled || !shouldPlayRef.current) return;
      safePlayVideo(videoEl, isMutedRef.current, () => setIsMuted(true));
    };

    const isHls = /\.m3u8(\?|$)/i.test(src);
    if (isHls) {
      const supportsNative = Boolean(
        videoEl.canPlayType && videoEl.canPlayType('application/vnd.apple.mpegurl')
      );
      if (supportsNative) {
        videoEl.src = src;
        tryPlayIfVisible();
      } else if (Hls.isSupported()) {
        const hls = new Hls({
          enableWorker: false,
          lowLatencyMode: false,
          maxBufferLength: 15,
          backBufferLength: 8,
        });
        hlsInstance = hls;
        hlsRef.current = hls;
        hls.on(Hls.Events.MANIFEST_PARSED, tryPlayIfVisible);
        hls.on(Hls.Events.FRAG_BUFFERED, () => {
          if (!cancelled && shouldPlayRef.current && videoEl.paused) {
            tryPlayIfVisible();
          }
        });
        hls.loadSource(src);
        hls.attachMedia(videoEl);
      }
    } else {
      if (videoEl.getAttribute('src') !== src) {
        videoEl.src = src;
        try {
          videoEl.load();
        } catch {
          // Ignore
        }
      }
      tryPlayIfVisible();
    }

    return () => {
      cancelled = true;
      if (hlsInstance) {
        hlsInstance.destroy();
        if (hlsRef.current === hlsInstance) hlsRef.current = null;
      }
      try {
        videoEl.pause();
        videoEl.removeAttribute('src');
        videoEl.load();
      } catch {
        // Ignore
      }
    };
  }, [src, isNearViewport]);

  useEffect(() => {
    const videoEl = videoElRef.current;
    if (!videoEl || !isNearViewport) return;
    if (shouldPlay) {
      safePlayVideo(videoEl, isMutedRef.current, () => setIsMuted(true));
    } else {
      try {
        videoEl.pause();
      } catch {
        // Ignore
      }
      setIsMuted(true);
    }
  }, [shouldPlay, isNearViewport]);

  useEffect(() => {
    const videoEl = videoElRef.current;
    if (!videoEl) return;
    prepareMutedAttributes(videoEl, isMuted);
  }, [isMuted]);

  const markFrameReadyIfDecoded = (el: HTMLVideoElement) => {
    if (el.readyState >= 2 && (el.videoWidth > 0 || el.currentTime > 0)) {
      setHasRenderedFrame(true);
    }
  };

  const handleToggleMute = (e: React.MouseEvent) => {
    e.stopPropagation();
    const nextMuted = !isMuted;
    setIsMuted(nextMuted);
    const videoEl = videoElRef.current;
    if (videoEl) {
      prepareMutedAttributes(videoEl, nextMuted);
      if (videoEl.paused && shouldPlayRef.current) {
        void videoEl.play().catch(() => {});
      }
    }
  };

  return (
    <div ref={containerRef} className="relative w-full rounded-xl overflow-hidden bg-slate-900">
      <video
        ref={videoElRef}
        muted={isMuted}
        autoPlay
        playsInline
        loop
        preload={isNearViewport ? 'auto' : 'metadata'}
        onLoadedMetadata={(e) => {
          if (shouldPlayRef.current && e.currentTarget.paused) {
            safePlayVideo(e.currentTarget, isMutedRef.current, () => setIsMuted(true));
          }
        }}
        onLoadedData={(e) => {
          const el = e.currentTarget;
          if (!el.paused) {
            markFrameReadyIfDecoded(el);
          }
          if (shouldPlayRef.current && el.paused) {
            safePlayVideo(el, isMutedRef.current, () => setIsMuted(true));
          }
        }}
        onCanPlay={(e) => {
          if (shouldPlayRef.current && e.currentTarget.paused) {
            safePlayVideo(e.currentTarget, isMutedRef.current, () => setIsMuted(true));
          }
        }}
        onPlaying={(e) => {
          markFrameReadyIfDecoded(e.currentTarget);
        }}
        onTimeUpdate={(e) => {
          if (!hasRenderedFrame && e.currentTarget.currentTime > 0) {
            markFrameReadyIfDecoded(e.currentTarget);
          }
        }}
        className={className}
      />
      {safePoster && (
        <img
          src={safePoster}
          alt=""
          loading="lazy"
          referrerPolicy="no-referrer"
          aria-hidden="true"
          onError={() => setPosterFailed(true)}
          className={`pointer-events-none absolute inset-0 z-10 w-full h-full object-cover transition-opacity duration-200 ${
            hasRenderedFrame ? 'opacity-0' : 'opacity-100'
          }`}
        />
      )}
      <button
        type="button"
        onClick={handleToggleMute}
        aria-label={isMuted ? 'Ativar som' : 'Silenciar vídeo'}
        className="absolute top-2.5 right-2.5 z-20 w-8 h-8 rounded-full bg-black/60 hover:bg-black/80 text-white flex items-center justify-center backdrop-blur-xs transition-colors"
      >
        {isMuted ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
      </button>
    </div>
  );
};
