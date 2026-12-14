import { useVelero } from '../../api/velero';
import { parseCron, typicalGap } from '../../model/cron';
import { autoWindow, RackWindow } from '../../model/rack';
import { useSettings } from '../../shell/settings';

/** The rack's window: the user's choice, else one that fits the backups (src/model/rack.ts autoWindow). */
export function useRackWindow(now: number): RackWindow {
  const v = useVelero();
  const [settings] = useSettings();
  if (settings.rackWindow) return settings.rackWindow;
  return autoWindow(v.backups.items, v.schedules.items, now, s => {
    const p = parseCron(s.spec?.schedule);
    return p.ok ? typicalGap(p.cron, now) : Infinity;
  });
}
