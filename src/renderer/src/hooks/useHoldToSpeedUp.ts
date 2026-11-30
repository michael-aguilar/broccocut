import type { MouseEvent, PointerEvent, RefObject } from 'react';
import { useCallback, useEffect, useRef, useState } from 'react';

// Broccocut: press and hold on the playing video to temporarily play faster, like YouTube/TikTok.

const holdDelayMs = 300;
const holdMultiplier = 2;
const maxRate = 16; // Chromium's limit

export default function useHoldToSpeedUp({ videoRef, playingRef, setPlaybackRate }: {
  videoRef: RefObject<HTMLVideoElement | null>,
  playingRef: RefObject<boolean>,
  setPlaybackRate: (rate: number) => void,
}) {
  const [holdRate, setHoldRate] = useState<number>();
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const restoreRateRef = useRef<number>(undefined);
  // the click that ends a hold must not toggle play/pause
  const suppressClickRef = useRef(false);

  const endHold = useCallback(() => {
    clearTimeout(timerRef.current);
    if (restoreRateRef.current == null) return;
    setPlaybackRate(restoreRateRef.current);
    restoreRateRef.current = undefined;
    setHoldRate(undefined);
  }, [setPlaybackRate]);

  useEffect(() => () => clearTimeout(timerRef.current), []);

  const onPointerDown = useCallback((e: PointerEvent) => {
    suppressClickRef.current = false;
    if (e.button !== 0 || !playingRef.current) return;
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      const video = videoRef.current;
      if (video == null || !playingRef.current) return;
      restoreRateRef.current = video.playbackRate;
      const rate = Math.min(video.playbackRate * holdMultiplier, maxRate);
      setPlaybackRate(rate);
      setHoldRate(rate);
      suppressClickRef.current = true;
    }, holdDelayMs);
  }, [playingRef, setPlaybackRate, videoRef]);

  const onClickCapture = useCallback((e: MouseEvent) => {
    if (!suppressClickRef.current) return;
    suppressClickRef.current = false;
    e.stopPropagation();
    e.preventDefault();
  }, []);

  return {
    holdRate,
    holdHandlers: {
      onPointerDown,
      onPointerUp: endHold,
      onPointerLeave: endHold,
      onPointerCancel: endHold,
      onClickCapture,
    },
  };
}
