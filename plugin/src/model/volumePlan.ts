/*
 * What a backup does to a volume once volume policies are counted
 * (internal/volumehelper at v1.19.0), on top of planVolume (volumes.ts),
 * which knows the backup's fields and the pod annotations only:
 *
 * - The first matching policy decides (the backup's own ConfigMap first,
 *   then the global one): skip saves only the definition; snapshot takes
 *   a CSI snapshot even when the backup says snapshotVolumes: false, and
 *   copies it out only when the backup moves data (snapshotMoveData), with
 *   the data mover the policy names; fs-backup copies the files whatever
 *   the pod annotations say; custom leaves the volume to a third-party
 *   plugin. The pod annotations and the backup's defaults are not read.
 * - No policy matches: the backup's fields and the pod annotations decide
 *   (planVolume).
 *
 * The snapshot class, in Velero's order (pkg/util/csi/volume_snapshot.go):
 * the PVC's annotation, the matching policy's snapshotClass, the backup's
 * annotation for the driver, the first class of the driver (in name
 * order) labelled for Velero, the first with the default annotation, the
 * only class of the driver.
 */

import { firstMatch, PolicyMatch, PolicySource, structuredVolume } from './policies';
import { ANNOTATIONS, LABELS, Obj } from './types';
import { csiDriverOf, Method, planVolume, VolumePlan, VolumeWorld } from './volumes';

export interface PolicyPlan extends VolumePlan {
  /** The policy that decided, if one matched. */
  policy?: PolicyMatch;
  /** The data mover a matching snapshot policy names. */
  dataMover?: string;
  /** A third-party plugin decides (custom action). */
  custom?: boolean;
}

/** The snapshot class for a driver in Velero 1.19's order, with a policy's class. */
export function snapshotClassInOrder(
  driver: string,
  pvc: Obj | null,
  classes: Obj[],
  policyClass?: string,
  backupAnnotations?: Record<string, string>
): { name?: string; why: string } {
  const ofDriver = classes.filter(c => c.driver === driver).sort((a, b) => a.metadata.name.localeCompare(b.metadata.name));
  const named = (n: string | undefined) => (n ? ofDriver.find(c => c.metadata.name === n) : undefined);
  const fromPvc = named(pvc?.metadata?.annotations?.[ANNOTATIONS.pvcSnapshotClass]);
  if (fromPvc) return { name: fromPvc.metadata.name, why: 'named by the volume (annotation)' };
  const fromPolicy = named(policyClass);
  if (fromPolicy) return { name: fromPolicy.metadata.name, why: 'named by a volume policy' };
  const fromBackup = named(backupAnnotations?.[`${ANNOTATIONS.backupSnapshotClassPrefix}_${driver.toLowerCase()}`]);
  if (fromBackup) return { name: fromBackup.metadata.name, why: 'named by the backup (annotation)' };
  const labelled = ofDriver.find(c => c.metadata.labels && LABELS.snapshotClass in c.metadata.labels);
  if (labelled) return { name: labelled.metadata.name, why: 'marked for Velero' };
  const def = ofDriver.find(c => c.metadata.annotations && ANNOTATIONS.defaultSnapshotClass in c.metadata.annotations);
  if (def) return { name: def.metadata.name, why: "the driver's default class" };
  if (ofDriver.length === 1) return { name: ofDriver[0].metadata.name, why: 'the only class of the driver' };
  if (!ofDriver.length) return { why: `no snapshot class for the driver ${driver}` };
  return { why: `${ofDriver.length} snapshot classes for ${driver} and none marked for Velero` };
}

/**
 * What a backup asking for `asked` (with `move`: snapshotMoveData) does to
 * `pvc`, policies counted.
 */
export function planWithPolicies(pvc: Obj, asked: Method, move: boolean, sources: PolicySource[], w: VolumeWorld): PolicyPlan {
  const pv = w.pvs.find(p => p.metadata.name === pvc.spec?.volumeName) ?? null;
  const m = sources.length ? firstMatch(sources, structuredVolume(pvc, pv)) : null;
  if (!m) return planVolume(pvc, asked, w);
  const params = m.policy.action.parameters ?? {};
  switch (m.policy.action.type) {
    case 'skip':
      return { method: 'skip', ready: true, policy: m };
    case 'custom':
      return { method: 'skip', ready: true, custom: true, policy: m, problem: 'A custom action: Velero leaves the volume to a third-party plugin that handles it, if one is installed.' };
    case 'fs-backup': {
      // The policy opts the volume in whatever the pod annotations say.
      const p = planVolume(pvc, 'file-copy', { ...w, pods: w.pods ? w.pods.map(stripExcludes) : null });
      return { ...p, method: 'file-copy', policy: m };
    }
    case 'snapshot': {
      const method: Method = move ? 'snapshot-and-copy' : 'snapshot';
      const dataMover = typeof params.dataMover === 'string' && params.dataMover ? params.dataMover : undefined;
      // Pods' file-copy opt-ins do not count: the policy decided.
      const base = planVolume(pvc, method, { ...w, pods: w.pods ? w.pods.map(stripOptIns) : null });
      const driver = csiDriverOf(pvc, w);
      if (!driver || !w.snapshotApi || !w.csiFeature) return { ...base, method, policy: m, dataMover };
      const policyClass = typeof params.snapshotClass === 'string' ? params.snapshotClass : undefined;
      const cls = snapshotClassInOrder(driver, pvc, w.snapshotClasses, policyClass, w.backupAnnotations);
      if (!cls.name)
        return { method, ready: false, driver, policy: m, dataMover, problem: `No snapshot class Velero can use: ${cls.why}.`, fix: 'Mark a snapshot class of this driver for Velero.' };
      if (method === 'snapshot-and-copy' && !w.nodeAgents)
        return { method, ready: false, driver, snapshotClass: cls.name, classWhy: cls.why, policy: m, dataMover, problem: 'No node agent runs: the snapshot would not be copied out.', fix: 'Turn on the node agent.' };
      const policyClassIgnored = policyClass && cls.why !== 'named by a volume policy' && !w.snapshotClasses.some(c => c.metadata.name === policyClass && c.driver === driver);
      return {
        method,
        ready: true,
        driver,
        snapshotClass: cls.name,
        classWhy: cls.why,
        policy: m,
        dataMover,
        ...(policyClassIgnored ? { problem: `The policy names the class ${policyClass}, which is not a class of ${driver}: Velero falls back to ${cls.name}.` } : {}),
      };
    }
  }
  return { ...planVolume(pvc, asked, w), policy: m };
}

const stripExcludes = (p: Obj): Obj => {
  const a = { ...(p.metadata.annotations ?? {}) };
  delete a[ANNOTATIONS.fsBackupExcludes];
  return { ...p, metadata: { ...p.metadata, annotations: a } };
};

const stripOptIns = (p: Obj): Obj => {
  const a = { ...(p.metadata.annotations ?? {}) };
  delete a[ANNOTATIONS.fsBackupVolumes];
  return { ...p, metadata: { ...p.metadata, annotations: a } };
};
