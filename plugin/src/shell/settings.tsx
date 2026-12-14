/*
 * Per-browser preferences, kept in localStorage: Velero's namespace when
 * Cellar cannot find it (or there are several), the rack's time window and
 * grouping, and the Kubernetes details switch (Velero's field names next
 * to the words for people).
 */

import React from 'react';

export type RackWindow = '24h' | '7d' | '30d';
export type RackGroup = 'schedule' | 'namespace';

export interface Settings {
  /** Velero's namespace; empty = found by Cellar. */
  namespace: string;
  /** '' = chosen by Cellar from the backups and schedules. */
  rackWindow: RackWindow | '';
  rackGroup: RackGroup;
  /** Show Velero's field names and the YAML details. */
  details: boolean;
}

const DEFAULTS: Settings = { namespace: '', rackWindow: '', rackGroup: 'schedule', details: false };
const KEY = 'cellar.settings';

function load(): Settings {
  try {
    const raw = window.localStorage.getItem(KEY);
    return raw ? { ...DEFAULTS, ...JSON.parse(raw) } : DEFAULTS;
  } catch {
    return DEFAULTS;
  }
}

const Ctx = React.createContext<[Settings, (p: Partial<Settings>) => void]>([DEFAULTS, () => undefined]);

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const [s, setS] = React.useState<Settings>(load);
  const update = React.useCallback((p: Partial<Settings>) => {
    setS(prev => {
      const next = { ...prev, ...p };
      try {
        window.localStorage.setItem(KEY, JSON.stringify(next));
      } catch {
        /* storage unavailable: keep in memory */
      }
      return next;
    });
  }, []);
  const value = React.useMemo(() => [s, update] as [Settings, (p: Partial<Settings>) => void], [s, update]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings() {
  return React.useContext(Ctx);
}
