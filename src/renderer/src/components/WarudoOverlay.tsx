import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent, RefObject } from 'react';
import { memo, useEffect, useRef, useState } from 'react';
import { FaEye, FaEyeSlash, FaUndoAlt } from 'react-icons/fa';
import { useTranslation } from 'react-i18next';

import type useWarudo from '../hooks/useWarudo';
import { transformBox, type Handle, type WarudoBox } from '../util/warudo';
import followVideo from '../warudoPlayer';
import styles from './WarudoOverlay.module.css';

const corners = ['nw', 'ne', 'sw', 'se'] as const;

function WarudoOverlay({ controls, videoRef, editingCrop }: {
  controls: ReturnType<typeof useWarudo>,
  videoRef: RefObject<HTMLVideoElement | null>,
  editingCrop: boolean,
}) {
  const { t } = useTranslation();
  const { layer, visible, setVisible, failed, setFailed, setPlacement } = controls;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{ box: WarudoBox, handle: Handle, x: number, y: number, id: number }>(undefined);
  const [draft, setDraft] = useState<WarudoBox>();
  const source = visible && !failed ? layer?.path : undefined;

  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !source) return undefined;
    return followVideo(video, canvas, source, () => setFailed(true));
  }, [videoRef, source, setFailed]);

  const aspect = layer && layer.videoWidth / layer.videoHeight;
  useEffect(() => {
    const frame = frameRef.current;
    const parent = frame?.parentElement;
    if (!frame || !parent || !aspect) return undefined;
    const resize = () => {
      const width = Math.min(parent.clientWidth, parent.clientHeight * aspect);
      frame.style.width = `${width}px`;
      frame.style.height = `${width / aspect}px`;
    };
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(parent);
    return () => observer.disconnect();
  }, [aspect]);

  if (!layer) return null;
  const box = draft ?? layer;

  function begin(event: ReactPointerEvent, handle: Handle) {
    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    drag.current = { box, handle, id: event.pointerId, x: event.clientX, y: event.clientY };
  }

  function move(event: ReactPointerEvent, commit = false) {
    const start = drag.current;
    const frame = frameRef.current;
    if (!frame || !start || start.id !== event.pointerId || !frame.clientWidth || !frame.clientHeight) return;
    const next = transformBox(start.box, start.handle, (event.clientX - start.x) / frame.clientWidth, (event.clientY - start.y) / frame.clientHeight);
    if (commit) {
      drag.current = undefined;
      setPlacement(next);
      setDraft(undefined);
    } else setDraft(next);
  }

  function nudge(event: ReactKeyboardEvent, handle: Handle) {
    const dx = Number(event.key === 'ArrowRight') - Number(event.key === 'ArrowLeft');
    const dy = Number(event.key === 'ArrowDown') - Number(event.key === 'ArrowUp');
    if (dx === 0 && dy === 0) return;
    event.preventDefault();
    event.stopPropagation();
    const step = event.shiftKey ? 0.05 : 0.005;
    setPlacement(transformBox(box, handle, dx * step, dy * step));
  }

  const toggleLabel = failed ? t('Retry Warudo preview') : (visible ? t('Hide Warudo in preview and Discord export') : t('Show Warudo in preview and Discord export'));
  const Eye = source ? FaEye : FaEyeSlash;
  return (
    <>
      <div className={styles['frame']} ref={frameRef}>
        {source && (
          <div
            data-warudo-box=""
            className={styles['box']}
            style={{ left: `${box.x * 100}%`, top: `${box.y * 100}%`, width: `${box.width * 100}%`, height: `${box.height * 100}%` }}
            onPointerMove={(e) => move(e)}
            onPointerUp={(e) => move(e, true)}
            onLostPointerCapture={() => { drag.current = undefined; setDraft(undefined); }}
          >
            <canvas ref={canvasRef} className={styles['canvas']} />
            {!editingCrop && (
              <>
                <button
                  type="button"
                  className={styles['move']}
                  data-warudo-handle="move"
                  aria-label={t('Move Warudo')}
                  title={t('Drag to move Warudo. Drag a corner to resize.')}
                  onPointerDown={(e) => begin(e, 'move')}
                  onKeyDown={(e) => nudge(e, 'move')}
                />
                {corners.map((corner) => (
                  <button
                    key={corner}
                    type="button"
                    className={styles['corner']}
                    data-warudo-handle={corner}
                    aria-label={t('Resize Warudo')}
                    onPointerDown={(e) => begin(e, corner)}
                    onKeyDown={(e) => nudge(e, corner)}
                  />
                ))}
              </>
            )}
          </div>
        )}
      </div>
      {!editingCrop && (
        <div className={styles['tools']}>
          <button
            type="button"
            data-warudo-toggle=""
            title={toggleLabel}
            aria-label={toggleLabel}
            aria-pressed={!!source}
            onClick={() => { setVisible(failed || !visible); setFailed(false); }}
          >
            <Eye aria-hidden />{failed ? t('Retry Warudo') : 'Warudo'}
          </button>
          {source && <button type="button" aria-label={t('Reset Warudo placement')} title={t('Reset Warudo placement')} onClick={() => setPlacement(undefined)}><FaUndoAlt aria-hidden /></button>}
        </div>
      )}
    </>
  );
}

export default memo(WarudoOverlay);
