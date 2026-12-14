/*
 * The volume policies a backup reads: its own ConfigMap (spec.resourcePolicy)
 * and the global one the server flag names, parsed as Velero does. Shared by
 * the Volumes screen's table and the policy editor's preview.
 */

import React from 'react';
import { useVelero } from '../../api/velero';
import { parsePolicies, PolicySource } from '../../model/policies';
import { BackupSpec, Obj } from '../../model/types';
import { useFresh } from '../server/fresh';

export interface Sources {
  global: PolicySource | null;
  /** The global ConfigMap the flag names is missing or invalid (the server cannot have started with it). */
  globalProblem: string | null;
  /** The sources of a backup spec: its own policy first, then the global one. */
  of: (spec: BackupSpec | undefined) => PolicySource[];
  /** Problems of a backup's own policy ConfigMap (Velero fails that backup). */
  problemOf: (spec: BackupSpec | undefined) => string | null;
}

export function usePolicySources(): Sources {
  const v = useVelero();
  const cms = useFresh('ConfigMap', v.configMaps);
  const globalName = v.server.configMaps.globalVolumePolicies;
  return React.useMemo(() => {
    const byName = (n: string) => cms?.find(c => c.metadata.name === n) ?? null;
    let global: PolicySource | null = null;
    let globalProblem: string | null = null;
    if (globalName && cms) {
      const cm = byName(globalName);
      if (!cm) globalProblem = `The global ConfigMap ${globalName} is missing: Velero does not start without it.`;
      else {
        const p = parsePolicies(cm, true);
        if (p.problems.length) globalProblem = `The global ConfigMap ${globalName} is invalid: ${p.problems[0]}`;
        else global = { scope: 'global', name: globalName, policies: p.doc?.volumePolicies ?? [] };
      }
    }
    const own = (spec: BackupSpec | undefined): { src: PolicySource | null; problem: string | null } => {
      const ref = spec?.resourcePolicy;
      if (!ref?.name || (ref.kind ?? '').toLowerCase() !== 'configmap') return { src: null, problem: null };
      const cm: Obj | null = byName(ref.name);
      if (!cm) return { src: null, problem: cms ? `Its volume policy ConfigMap ${ref.name} is missing: Velero fails the backup.` : null };
      const p = parsePolicies(cm);
      if (p.problems.length) return { src: null, problem: `Its volume policy ${ref.name} is invalid: ${p.problems[0]}` };
      return { src: { scope: 'backup', name: ref.name, policies: p.doc?.volumePolicies ?? [] }, problem: null };
    };
    return {
      global,
      globalProblem,
      of: spec => [own(spec).src, global].filter((x): x is PolicySource => !!x),
      problemOf: spec => own(spec).problem ?? globalProblem,
    };
  }, [cms, globalName]);
}
