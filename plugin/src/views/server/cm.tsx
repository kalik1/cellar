/*
 * Writing the ConfigMaps Velero reads (volume policies, node agent,
 * repository maintenance, repository settings): the object as Velero
 * expects it, the change preview with Velero's own checks done first, and
 * the rules every editor shares: a ConfigMap a server flag names is never
 * deleted (Velero would not start), and one Velero would refuse is never
 * applied.
 */

import Box from '@mui/material/Box';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useCanState } from '../../api/permissions';
import { useVelero } from '../../api/velero';
import { Obj } from '../../model/types';
import { previewChange } from '../../ui/ChangeDialog';
import { Notice } from '../../ui/kit';
import { StateLabel } from '../../ui/Mark';
import { useTokens } from '../../ui/useTokens';
import { noteWrite } from './fresh';

export const ADMIN = 'Your role cannot change the ConfigMaps Velero reads (cellar-admin)';

/** A ConfigMap with its kind (list items come without one). */
export function asConfigMap(o: Obj): Obj {
  return { ...o, apiVersion: 'v1', kind: 'ConfigMap' };
}

/** A new ConfigMap in Velero's namespace. */
export function newConfigMap(name: string, ns: string, data: Record<string, string>, labels?: Record<string, string>): Obj {
  return { apiVersion: 'v1', kind: 'ConfigMap', metadata: { name, namespace: ns, ...(labels ? { labels } : {}) }, data };
}

/** Whether the user may create, update and delete ConfigMaps in Velero's namespace (null while asking). */
export function useConfigMapRights(): { create: boolean | null; update: boolean | null; remove: boolean | null } {
  const v = useVelero();
  const a = (verb: string) => (v.ns ? { verb, group: '', resource: 'configmaps', namespace: v.ns } : null);
  return { create: useCanState(a('create')), update: useCanState(a('update')), remove: useCanState(a('delete')) };
}

/** The names of the ConfigMaps the server and node agent flags name: never deleted. */
export function useNamedConfigMaps(): Set<string> {
  const v = useVelero();
  const c = v.server.configMaps;
  return new Set([c.globalVolumePolicies, c.backupRepository, c.repoMaintenance, c.defaultResourceModifier, c.resourcePolicies, v.nodeAgents.configMap, typeof v.nodeAgents.flags['backup-repository-configmap'] === 'string' ? (v.nodeAgents.flags['backup-repository-configmap'] as string) : undefined].filter((x): x is string => !!x));
}

/** Writes a ConfigMap through the change preview (create when `before` is null), then refreshes the lists. */
export function writeConfigMap(o: {
  title: string;
  before: Obj | null;
  after: Obj;
  consequences?: React.ReactNode[];
  warning?: React.ReactNode;
  action?: string;
  refresh: () => void;
  onDone?: () => void;
}): Promise<boolean> {
  return previewChange({
    title: o.title,
    op: o.before ? 'update' : 'create',
    before: o.before ? asConfigMap(o.before) : undefined,
    after: asConfigMap(o.after),
    consequences: o.consequences,
    warning: o.warning ?? helmWarning(o.before),
    action: o.action ?? (o.before ? 'Save' : 'Create'),
    onDone: result => {
      if (result) noteWrite('ConfigMap', o.after.metadata.namespace, o.after.metadata.name, result);
      o.refresh();
      o.onDone?.();
    },
  });
}

/** A ConfigMap a Helm release made comes back to the release's values at its next upgrade: say so before a change. */
export function helmWarning(cm: Obj | null | undefined): string | undefined {
  const release = cm?.metadata?.annotations?.['meta.helm.sh/release-name'];
  if (cm?.metadata?.labels?.['app.kubernetes.io/managed-by'] !== 'Helm' && !release) return undefined;
  return `The Helm release ${release ?? ''} made this ConfigMap: its next upgrade puts the release's values back. Change them in the release's values too, or the change is lost then.`.replace('  ', ' ');
}

/** Deletes a ConfigMap no flag names. */
export function deleteConfigMap(o: { cm: Obj; what: string; consequences: React.ReactNode[]; refresh: () => void; onDone?: () => void }): Promise<boolean> {
  return previewChange({
    title: `Delete ${o.what} ${o.cm.metadata.name}`,
    op: 'delete',
    before: asConfigMap(o.cm),
    consequences: o.consequences,
    typeToConfirm: o.cm.metadata.name,
    danger: true,
    action: 'Delete',
    onDone: () => {
      noteWrite('ConfigMap', o.cm.metadata.namespace, o.cm.metadata.name, null);
      o.refresh();
      o.onDone?.();
    },
  });
}

/** Velero's verdict on the edited content: what stops it (refused), what it ignores. */
export function Checks({ problems, notes, ok }: { problems: string[]; notes: string[]; ok: string }) {
  const t = useTokens();
  if (!problems.length && !notes.length)
    return (
      <Box sx={{ fontSize: t.type.small }}>
        <StateLabel tone="ok">{ok}</StateLabel>
      </Box>
    );
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
      {problems.length > 0 && (
        <Notice tone="err" title="Velero would refuse this: fix it before saving">
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {problems.map(p => (
              <li key={p}>{p}</li>
            ))}
          </Box>
        </Notice>
      )}
      {notes.length > 0 && (
        <Notice tone="warn" title="Velero accepts this, but">
          <Box component="ul" sx={{ m: 0, pl: 2.5 }}>
            {notes.map(p => (
              <li key={p}>{p}</li>
            ))}
          </Box>
        </Notice>
      )}
    </Box>
  );
}

/** A raw text editor (JSON or YAML) of a ConfigMap value. */
export function RawText({ value, onChange, label, rows = 16 }: { value: string; onChange: (v: string) => void; label: string; rows?: number }) {
  const t = useTokens();
  return (
    <TextField
      multiline
      minRows={rows}
      fullWidth
      value={value}
      onChange={e => onChange(e.target.value)}
      inputProps={{ 'aria-label': label, spellCheck: false, style: { fontFamily: t.font.mono, fontSize: t.type.small, lineHeight: 1.5 } }}
    />
  );
}

/** A note across a panel (a hairline above or below), its text at a readable width. */
export function Footnote({ children, top = true, small = true }: { children: React.ReactNode; top?: boolean; small?: boolean }) {
  const t = useTokens();
  return (
    <Box sx={{ px: 2, py: 1.25, fontSize: small ? t.type.small : t.type.body, color: t.muted, [top ? 'borderTop' : 'borderBottom']: `1px solid ${t.rule}` }}>
      <Box sx={{ maxWidth: '80ch' }}>{children}</Box>
    </Box>
  );
}
