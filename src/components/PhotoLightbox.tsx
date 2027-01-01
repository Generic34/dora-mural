import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Heart, X, ZoomIn, ZoomOut } from 'lucide-react';
import { MastodonMediaAttachment } from '../types/fediverse';
import { isSafeHttpUrl } from '../utils/safeHtml';
import { useModalBackHandler } from '../utils/backHistory';
import { useI18n } from '../i18n/I18nContext';

interface PhotoLightboxProps {
  images: MastodonMediaAttachment[];
  index: number;
  onChangeIndex: (nextIndex: number) => void;
  onClose: () => void;
  onSingleTapLike?: () => void;
}

const MIN_SCALE = 1;
const MAX_SCALE = 4;
const DOUBLE_TAP_SCALE = 2.5;

function clamp(val: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, val));
}

function getTouchDistance(t1: React.Touch, t2: React.Touch): number {
  return Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY);
}

/**
 * Fullscreen photo lightbox with:
 * - Two-finger pinch-to-zoom (1x to 4x)
 * - Double-tap to zoom in / reset (1x <-> 2.5x)
 * - Single-finger pan while zoomed (> 1x)
 * - Horizontal carousel swipe ONLY when zoom is at 1x
 * - Hardware/gesture Back button integration
 */
export function PhotoLightbox({
  images,
  index,
  onChangeIndex,
  onClose,
  onSingleTapLike,
}: PhotoLightboxProps) {
  const { t } = useI18n();
  const [scale, setScale] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [isInteracting, setIsInteracting] = useState(false);
  const [heartBurst, setHeartBurst] = useState(false);

  const stageRef = useRef<HTMLDivElement>(null);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);
  const panStartRef = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);
  const didGestureRef = useRef(false);
  const lastTapTimeRef = useRef(0);
  const singleTapTimerRef = useRef<number | null>(null);

  useModalBackHandler(true, onClose);

  // Reset zoom/pan whenever active slide changes
  useEffect(() => {
    setScale(1);
    setOffset({ x: 0, y: 0 });
  }, [index]);

  // Escape key support on desktop
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && scale <= 1.02 && index < images.length - 1) {
        onChangeIndex(index + 1);
      } else if (e.key === 'ArrowLeft' && scale <= 1.02 && index > 0) {
        onChangeIndex(index - 1);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
    };
  }, [index, images.length, onChangeIndex, onClose, scale]);

  const clampOffset = useCallback((x: number, y: number, targetScale: number) => {
    if (targetScale <= 1.02) return { x: 0, y: 0 };
    const rect = stageRef.current?.getBoundingClientRect();
    const maxX = rect ? (rect.width * (targetScale - 1)) / 2 : 240;
    const maxY = rect ? (rect.height * (targetScale - 1)) / 2 : 240;
    return {
      x: clamp(x, -maxX, maxX),
      y: clamp(y, -maxY, maxY),
    };
  }, []);

  const toggleDoubleTapZoom = useCallback(
    (clientX?: number, clientY?: number) => {
      if (scale > 1.05) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
        return;
      }
      const nextScale = DOUBLE_TAP_SCALE;
      const rect = stageRef.current?.getBoundingClientRect();
      if (rect && typeof clientX === 'number' && typeof clientY === 'number') {
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const nextOffset = clampOffset(
          (cx - clientX) * (nextScale - 1) * 0.65,
          (cy - clientY) * (nextScale - 1) * 0.65,
          nextScale
        );
        setScale(nextScale);
        setOffset(nextOffset);
      } else {
        setScale(nextScale);
        setOffset({ x: 0, y: 0 });
      }
    },
    [clampOffset, scale]
  );

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      e.stopPropagation();
      pinchStartDistRef.current = getTouchDistance(e.touches[0], e.touches[1]);
      pinchStartScaleRef.current = scale;
      panStartRef.current = null;
      swipeStartRef.current = null;
      didGestureRef.current = true;
      setIsInteracting(true);
      return;
    }

    if (e.touches.length === 1) {
      const touch = e.touches[0];
      didGestureRef.current = false;
      if (scale > 1.02) {
        panStartRef.current = {
          x: touch.clientX,
          y: touch.clientY,
          ox: offset.x,
          oy: offset.y,
        };
        swipeStartRef.current = null;
        setIsInteracting(true);
      } else {
        panStartRef.current = null;
        swipeStartRef.current = { x: touch.clientX, y: touch.clientY };
      }
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2 && pinchStartDistRef.current) {
      const dist = getTouchDistance(e.touches[0], e.touches[1]);
      const ratio = dist / Math.max(1, pinchStartDistRef.current);
      const nextScale = clamp(pinchStartScaleRef.current * ratio, MIN_SCALE, MAX_SCALE);
      setScale(nextScale);
      setOffset((prev) => clampOffset(prev.x, prev.y, nextScale));
      didGestureRef.current = true;
      return;
    }

    if (e.touches.length === 1 && panStartRef.current && scale > 1.02) {
      const touch = e.touches[0];
      const dx = touch.clientX - panStartRef.current.x;
      const dy = touch.clientY - panStartRef.current.y;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) {
        didGestureRef.current = true;
      }
      setOffset(clampOffset(panStartRef.current.ox + dx, panStartRef.current.oy + dy, scale));
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    if (pinchStartDistRef.current !== null && e.touches.length < 2) {
      pinchStartDistRef.current = null;
      setIsInteracting(false);
      if (scale < 1.06) {
        setScale(1);
        setOffset({ x: 0, y: 0 });
      }
      return;
    }

    if (panStartRef.current && e.touches.length === 0) {
      panStartRef.current = null;
      setIsInteracting(false);
      return;
    }

    // Horizontal carousel swipe is ONLY allowed when zoom is 1x
    if (swipeStartRef.current && scale <= 1.02 && images.length > 1) {
      const start = swipeStartRef.current;
      swipeStartRef.current = null;
      const endTouch = e.changedTouches[0];
      if (endTouch) {
        const deltaX = endTouch.clientX - start.x;
        const deltaY = Math.abs(endTouch.clientY - start.y);
        if (Math.abs(deltaX) >= 40 && Math.abs(deltaX) > deltaY) {
          didGestureRef.current = true;
          const nextIdx =
            deltaX < 0 ? Math.min(images.length - 1, index + 1) : Math.max(0, index - 1);
          if (nextIdx !== index) {
            onChangeIndex(nextIdx);
          }
        }
      }
    } else {
      swipeStartRef.current = null;
    }
  };

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (didGestureRef.current) {
      didGestureRef.current = false;
      return;
    }

    const now = Date.now();
    const elapsed = now - lastTapTimeRef.current;
    lastTapTimeRef.current = now;

    // Double-tap -> toggle zoom 1x <-> 2.5x
    if (elapsed > 0 && elapsed < 280) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      lastTapTimeRef.current = 0;
      toggleDoubleTapZoom(e.clientX, e.clientY);
      return;
    }

    // Single-tap at 1x -> optional heart burst like (after confirming not a double-tap)
    if (scale <= 1.02 && onSingleTapLike) {
      if (singleTapTimerRef.current !== null) {
        window.clearTimeout(singleTapTimerRef.current);
      }
      singleTapTimerRef.current = window.setTimeout(() => {
        singleTapTimerRef.current = null;
        setHeartBurst(true);
        window.setTimeout(() => setHeartBurst(false), 650);
        onSingleTapLike();
      }, 280);
    }
  };

  const activeMedia = images[index];
  const src = isSafeHttpUrl(activeMedia?.url || activeMedia?.preview_url) || '';

  return (
    <div
      ref={stageRef}
      role="dialog"
      aria-modal="true"
      onClick={() => {
        if (scale <= 1.02) {
          onClose();
        }
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      style={{ touchAction: 'none' }}
      className="fixed inset-0 z-[100] bg-black/95 flex flex-col items-center justify-center p-4 select-none overflow-hidden"
    >
      {/* Top Controls (Zoom toggle + Close) */}
      <div
        className="absolute top-3 left-3 right-3 z-20 flex items-center justify-between gap-2 pointer-events-none"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          onClick={() => toggleDoubleTapZoom()}
          aria-label={scale > 1.05 ? 'Reduzir zoom' : 'Ampliar zoom'}
          className="pointer-events-auto h-9 px-3 rounded-full bg-white/15 hover:bg-white/25 text-white text-[0.75rem] font-semibold backdrop-blur-xs inline-flex items-center gap-1.5 transition-colors"
        >
          {scale > 1.05 ? (
            <>
              <ZoomOut className="w-4 h-4" />
              <span>{scale.toFixed(1)}x</span>
            </>
          ) : (
            <>
              <ZoomIn className="w-4 h-4" />
              <span>1x</span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onClose}
          aria-label={t.close}
          className="pointer-events-auto w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white backdrop-blur-xs flex items-center justify-center transition-colors"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      {/* Zoomable Image Stage */}
      <div
        className="relative max-w-full max-h-[84%] flex items-center justify-center"
        onClick={handleImageClick}
      >
        <img
          src={src}
          alt={activeMedia?.description || ''}
          draggable={false}
          style={{
            transform: `translate3d(${offset.x}px, ${offset.y}px, 0) scale(${scale})`,
            transition: isInteracting ? 'none' : 'transform 180ms ease-out',
            transformOrigin: 'center center',
          }}
          className="max-w-full max-h-[80dvh] object-contain rounded-xl shadow-2xl cursor-pointer will-change-transform"
        />

        {heartBurst && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
            <Heart
              className="w-24 h-24 text-rose-500 drop-shadow-[0_6px_24px_rgba(244,63,94,0.65)] animate-ping"
              fill="currentColor"
            />
          </div>
        )}
      </div>

      {/* Carousel Dots */}
      {images.length > 1 && (
        <div
          className="mt-5 z-20 flex items-center justify-center gap-1.5"
          onClick={(e) => e.stopPropagation()}
        >
          {images.map((_, idx) => (
            <button
              key={idx}
              type="button"
              aria-label={`${idx + 1}`}
              onClick={() => onChangeIndex(idx)}
              className={`h-1.5 rounded-full transition-all ${
                idx === index ? 'w-4 bg-white' : 'w-1.5 bg-white/45'
              }`}
            />
          ))}
        </div>
      )}
    </div>
  );
}
