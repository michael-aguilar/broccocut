import { useEffect, useMemo, useState } from 'react';

import { companionPath, isNvidiaName, placementFromBox, restoreBox, type WarudoBox, type WarudoLayer } from '../util/warudo';
import type { UserSettingsRoot } from './useUserSettingsRoot';

const { stat, watch } = window.require('node:fs/promises');
const { dirname, basename } = window.require('node:path');

export default function useWarudo(filePath: string | undefined, videoWidth: number, videoHeight: number, reload: number, { settings: { warudoOverlay }, setWarudoOverlay }: UserSettingsRoot) {
  const [found, setFound] = useState<string>();
  const { visible, placement } = warudoOverlay;
  const setPlacement = (box?: WarudoBox) => setWarudoOverlay((prev) => ({ ...prev, placement: box ? placementFromBox(box) : null }));
  const setVisible = (value: boolean) => setWarudoOverlay((prev) => ({ ...prev, visible: value }));
  const [failed, setFailed] = useState(false);
  const path = filePath && /\.mp4$/i.test(filePath) ? companionPath(filePath) : undefined;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timeout: number;
    let revision = 0;
    async function check() {
      revision += 1;
      const current = revision;
      const exists = path != null && await stat(path).then((info) => info.isFile() && info.size > 0, () => false);
      if (signal.aborted || current !== revision) return;
      setFound(exists ? path : undefined);
      setFailed(false);
    }

    // Replay publishes the completed MOV by rename, sometimes well after the game is open.
    async function waitForFile() {
      if (!path || !filePath || !isNvidiaName(filePath)) return;
      try {
        const name = basename(path).toLowerCase();
        for await (const event of watch(dirname(path), { signal, persistent: false })) {
          if (event.filename?.toLowerCase() === name) {
            window.clearTimeout(timeout);
            timeout = window.setTimeout(() => { check(); }, 150);
          }
        }
      } catch {
        // Some network filesystems cannot subscribe. The initial lookup still works.
      }
    }

    waitForFile();
    check();
    return () => { controller.abort(); window.clearTimeout(timeout); };
  }, [filePath, path, reload]);

  const aspect = videoWidth / videoHeight;
  const layer = useMemo<WarudoLayer | undefined>(() => {
    if (!path || found !== path || !(videoWidth > 0 && videoHeight > 0)) return undefined;
    return { path, videoWidth, videoHeight, ...restoreBox(placement, aspect) };
  }, [aspect, found, path, placement, videoHeight, videoWidth]);

  return { layer, visible, setVisible, failed, setFailed, setPlacement };
}
