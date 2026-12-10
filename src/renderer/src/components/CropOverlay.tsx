import type { PointerEvent as ReactPointerEvent } from 'react';
import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import type { BsfCropParams } from '../types';
import type { FFprobeStream } from '../../../common/ffprobe';
import styles from './CropOverlay.module.css';

// Broccocut: freeform crop box drawn over the video. The crop is stored as pixels to remove from each
// edge (the same params as the Tracks panel's lossless crop), so both Export and Discord export use it.

interface Rect { x: number, y: number, w: number, h: number }
type DragMode = 'move' | 'draw' | `resize-${string}`;

const minSize = 32;
const handles = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;

// H.264/HEVC can only crop in steps of 2 pixels
const even = (n: number) => Math.round(n / 2) * 2;

// The crop is in the stream's own (unrotated) pixels, so the tool is only offered for unrotated video.
// Newer ffprobe reports rotation in side_data_list instead of the rotate tag.
export function hasDisplayRotation(stream: FFprobeStream) {
  const tagRotation = parseInt(stream.tags?.rotate ?? '0', 10) || 0;
  const sideData = (stream as { side_data_list?: { rotation?: number }[] }).side_data_list;
  const sideDataRotation = sideData?.find((d) => d.rotation != null)?.rotation ?? 0;
  return tagRotation % 360 !== 0 || sideDataRotation % 360 !== 0;
}

export const isCropActive = (crop: BsfCropParams | undefined) => crop != null && (crop.left > 0 || crop.right > 0 || crop.top > 0 || crop.bottom > 0);

const cropToRect = (crop: BsfCropParams | undefined, width: number, height: number): Rect => (
  crop == null
    ? { x: 0, y: 0, w: width, h: height }
    : { x: crop.left, y: crop.top, w: width - crop.left - crop.right, h: height - crop.top - crop.bottom }
);

function rectToCrop({ x, y, w, h }: Rect, width: number, height: number): BsfCropParams {
  const left = Math.max(0, even(x));
  const top = Math.max(0, even(y));
  return { left, top, right: Math.max(0, even(width - left - w)), bottom: Math.max(0, even(height - top - h)) };
}

function CropOverlay({ videoWidth, videoHeight, crop, editing, onChange, onDone }: {
  videoWidth: number,
  videoHeight: number,
  crop: BsfCropParams | undefined,
  editing: boolean,
  onChange: (newCrop: BsfCropParams | undefined) => void,
  onDone: () => void,
}) {
  const { t } = useTranslation();
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerSize, setContainerSize] = useState({ width: 0, height: 0 });
  // while dragging, the box lives here and is only committed on release
  const [draft, setDraft] = useState<Rect>();
  const dragRef = useRef<{ mode: DragMode, startX: number, startY: number, startRect: Rect }>(undefined);

  useEffect(() => {
    const el = containerRef.current;
    if (el == null) return undefined;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setContainerSize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // where the video is drawn inside the container (object-fit: contain)
  const scale = Math.min(containerSize.width / videoWidth, containerSize.height / videoHeight) || 1;
  const offsetX = (containerSize.width - (videoWidth * scale)) / 2;
  const offsetY = (containerSize.height - (videoHeight * scale)) / 2;

  const rect = draft ?? cropToRect(crop, videoWidth, videoHeight);

  const toVideoPoint = useCallback((e: ReactPointerEvent) => {
    const bounds = containerRef.current!.getBoundingClientRect();
    return {
      x: Math.min(Math.max((e.clientX - bounds.left - offsetX) / scale, 0), videoWidth),
      y: Math.min(Math.max((e.clientY - bounds.top - offsetY) / scale, 0), videoHeight),
    };
  }, [offsetX, offsetY, scale, videoHeight, videoWidth]);

  const onPointerDown = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    const { handle } = target.dataset;
    let mode: DragMode = 'draw';
    if (handle != null) mode = `resize-${handle}`;
    else if (target.dataset['cropBox'] != null) mode = 'move';
    const { x, y } = toVideoPoint(e);
    dragRef.current = { mode, startX: x, startY: y, startRect: rect };
    e.currentTarget.setPointerCapture(e.pointerId);
    e.stopPropagation();
  }, [rect, toVideoPoint]);

  const onPointerMove = useCallback((e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag == null) return;
    const { x, y } = toVideoPoint(e);
    const dx = x - drag.startX;
    const dy = y - drag.startY;
    const s = drag.startRect;

    if (drag.mode === 'draw') {
      setDraft({ x: Math.min(drag.startX, x), y: Math.min(drag.startY, y), w: Math.abs(dx), h: Math.abs(dy) });
      return;
    }
    if (drag.mode === 'move') {
      setDraft({
        ...s,
        x: Math.min(Math.max(s.x + dx, 0), videoWidth - s.w),
        y: Math.min(Math.max(s.y + dy, 0), videoHeight - s.h),
      });
      return;
    }

    const edges = new Set(drag.mode.slice('resize-'.length));
    let left = s.x;
    let top = s.y;
    let right = s.x + s.w;
    let bottom = s.y + s.h;
    if (edges.has('w')) left = Math.min(Math.max(s.x + dx, 0), right - minSize);
    if (edges.has('e')) right = Math.max(Math.min(right + dx, videoWidth), left + minSize);
    if (edges.has('n')) top = Math.min(Math.max(s.y + dy, 0), bottom - minSize);
    if (edges.has('s')) bottom = Math.max(Math.min(bottom + dy, videoHeight), top + minSize);
    setDraft({ x: left, y: top, w: right - left, h: bottom - top });
  }, [toVideoPoint, videoHeight, videoWidth]);

  const onPointerUp = useCallback(() => {
    const drag = dragRef.current;
    dragRef.current = undefined;
    if (drag == null || draft == null) return;
    setDraft(undefined);
    // a click without dragging on the dimmed area shouldn't collapse the box
    if (draft.w < minSize || draft.h < minSize) return;
    const newCrop = rectToCrop(draft, videoWidth, videoHeight);
    onChange(isCropActive(newCrop) ? newCrop : undefined);
  }, [draft, onChange, videoHeight, videoWidth]);

  // the container always renders, so its size is known before the crop is shown
  const visible = editing || isCropActive(crop);

  const box = {
    left: offsetX + (rect.x * scale),
    top: offsetY + (rect.y * scale),
    width: rect.w * scale,
    height: rect.h * scale,
  };
  const finalCrop = rectToCrop(rect, videoWidth, videoHeight);
  const finalWidth = videoWidth - finalCrop.left - finalCrop.right;
  const finalHeight = videoHeight - finalCrop.top - finalCrop.bottom;

  return (
    <div
      ref={containerRef}
      className={styles['container']}
      data-editing={editing}
      onPointerDown={editing ? onPointerDown : undefined}
      onPointerMove={editing ? onPointerMove : undefined}
      onPointerUp={editing ? onPointerUp : undefined}
      onPointerCancel={editing ? onPointerUp : undefined}
    >
      {visible && (
        <div className={styles['box']} data-crop-box="" style={box}>
          {editing && (
            <>
              <div className={styles['thirds']} />
              {handles.map((h) => <div key={h} className={styles['handle']} data-handle={h} />)}
            </>
          )}
        </div>
      )}

      {editing && (
        <div className={styles['toolbar']} onPointerDown={(e) => e.stopPropagation()}>
          <span className={styles['size']}>{finalWidth} × {finalHeight}</span>
          <button type="button" className={styles['button']} onClick={() => onChange(undefined)}>{t('Reset')}</button>
          <button type="button" className={styles['button']} data-primary="" onClick={onDone}>{t('Done')}</button>
        </div>
      )}
    </div>
  );
}

export default memo(CropOverlay);
