/*
 * Per-browser preferences, kept in localStorage: Velero's namespace when
 * Cellar cannot find it (or there are several), per cluster, the rack's time window and
 * grouping, and the Kubernetes details switch (Velero's field names next
 * to the words for people).
 */

import React from 'react';

export type RackWindow = '24h' | '7d' | '30d';
export type RackGroup = 'schedule' | 'namespace';

export interface Settings {
  /** Velero's namespace by cluster, when the user chose or typed it (absent: found by Cellar). */
  namespaces: Record<string, string>;
  /** '' = chosen by Cellar from the backups and schedules. */
  rackWindow: RackWindow | '';
  rackGroup: RackGroup;
  /** Show Velero's field names and the YAML details. */
  details: boolean;
}

const DEFAULTS: Settings = { namespaces: {}, rackWindow: '', rackGroup: 'schedule', details: false };
const KEY = 'cellar.settings';

function load(): Settings {
  try {
    const raw = window.localStorage.getItem(KEY);
    // An older build kept one `namespace` for every cluster: it is not carried over.
    const stored = raw ? JSON.parse(raw) : {};
    delete stored.namespace;
    return { ...DEFAULTS, ...stored };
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

/** Velero's namespace the user chose or typed for `cluster` ('' = found by Cellar), and how to set or clear it. */
export function useClusterNamespace(cluster: string): [string, (ns: string) => void] {
  const [settings, update] = useSettings();
  const ns = settings.namespaces?.[cluster] ?? '';
  const set = React.useCallback(
    (next: string) => {
      const all = { ...(settings.namespaces ?? {}) };
      if (next) all[cluster] = next;
      else delete all[cluster];
      update({ namespaces: all });
    },
    [cluster, settings.namespaces, update]
  );
  return [ns, set];
}
