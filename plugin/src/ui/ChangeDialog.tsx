/*
 * The change preview (Cairn's ChangeDialog): what will change in
 * Kubernetes as a YAML diff of the object before and after, what it means,
 * a server-side dry run ("Validate") and Apply. Every write Cellar makes
 * goes through it. Applying runs a task (src/api/tasks.ts) that can wait
 * for Velero to confirm the outcome (`until`).
 *
 * Secret values never show: `redact` lists the fields whose values the
 * preview replaces with a placeholder (a Secret's data and stringData by
 * default), and the answer of the API server is not shown. A Secret that
 * exists (asked with a dry-run create when the preview opens) is not
 * replaced: the preview says "replace key X of Secret Y", and Apply sends a
 * merge patch of that key only (src/api/apply.ts writeSecretKeys).
 *
 * One change may write several objects (`others`: a location and its
 * credentials Secret, the two schedules of a protection plan, the old
 * default location unset before the new one is set): each is shown in the
 * diff, validated with the dry run and applied in order, `before` ones
 * first, then the main object, then the `after` ones, in one task.
 */

import { Icon } from '@iconify/react';
import Box from '@mui/material/Box';
import Button from '@mui/material/Button';
import CircularProgress from '@mui/material/CircularProgress';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import TextField from '@mui/material/TextField';
import yaml from 'js-yaml';
import React from 'react';
import { applyChange, ChangeOp, secretExists, secretKeys, secretKeysPatch, writeSecretKeys } from '../api/apply';
import { errorText } from '../api/client';
import { runTask } from '../api/tasks';
import { cleanForDiff, diffLines, withContext } from '../model/diff';
import { Until } from '../model/tasks';
import { Obj } from '../model/types';
import { openDialog } from './dialogs';
import { Notice } from './kit';
import { STATE } from './tokens';
import { useTokens } from './useTokens';

/** Another object written by the same change, before (default) or after the main one. */
export interface ChangeStep {
  op: ChangeOp;
  before?: Obj | null;
  after?: Obj | null;
  when?: 'before' | 'after';
}

export interface ChangeOptions {
  /** The task's title, with its verb: "Back up shop". */
  title: string;
  op: ChangeOp;
  /** The object as it is (update, delete). */
  before?: Obj | null;
  /** The object as it will be (create, update). */
  after?: Obj | null;
  /** What it means, one line each. */
  consequences?: React.ReactNode[];
  /** Shown as a warning above the diff. */
  warning?: React.ReactNode;
  /** Requires typing this (the backup's name) before Apply. */
  typeToConfirm?: string;
  /** Label of the apply button, a verb ("Back up now", "Delete backup"). */
  action?: string;
  danger?: boolean;
  /** Who acts on the change, under the diff (default: from the kind). */
  note?: React.ReactNode;
  /** What the task waits for after the API call (Velero's confirmation). */
  until?: Until;
  /** The same, from the object the API server returned (generateName). */
  untilFrom?: (created: Obj) => Until | undefined;
  /** Dotted paths whose values are hidden in the preview (default for Secrets: data, stringData). */
  redact?: string[];
  /** Called after a successful apply with the API server's answer (never for Secrets). */
  onDone?: (result: Obj | null) => void;
  /** Other objects the same change writes (shown, validated and applied with it). */
  others?: ChangeStep[];
}

/** Who turns the Kubernetes object into something, in words (`op`: a delete says what stops). */
export function actorNote(o: { apiVersion?: string; kind?: string } | null | undefined, op: ChangeOp = 'create'): string {
  const g = (o?.apiVersion ?? '').split('/')[0];
  if (op === 'delete')
    switch (o?.kind) {
      case 'Schedule':
        return "Velero's server starts no backup from it any more.";
      case 'BackupStorageLocation':
        return "Velero's server stops checking it and writing to it.";
      case 'Restore':
        return "Velero's server deletes the restore's record and its files in the storage location; what it restored stays.";
      case 'ConfigMap':
        return 'Velero no longer finds it: a backup, restore or node agent that names it fails or warns.';
      default:
        return g === 'velero.io' ? "Velero's server stops acting on it." : 'Kubernetes deletes it.';
    }
  switch (o?.kind) {
    case 'Backup':
      return "Velero's server picks it up and runs the backup.";
    case 'Restore':
      return "Velero's server picks it up and runs the restore.";
    case 'DeleteBackupRequest':
      return "Velero's server deletes the backup, its files in the storage location and its snapshots.";
    case 'Schedule':
      return "Velero's server starts backups from it at the times it names.";
    case 'BackupStorageLocation':
      return "Velero's server checks the location and keeps backups there.";
    case 'Secret':
      return 'Velero reads it when it uses the location. Cellar never reads it back.';
    case 'ConfigMap':
      return 'Velero reads it when a backup, restore or node agent uses it.';
  }
  if (g === 'velero.io') return "Velero's server acts on it.";
  if (g === 'snapshot.storage.k8s.io') return "Velero's server reads it at the next backup.";
  return 'Kubernetes stores it.';
}

const HIDDEN = '(hidden: Cellar never shows secret values)';

function redacted(o: Obj | null | undefined, paths: string[]): Obj | null | undefined {
  if (!o || !paths.length) return o;
  const c = JSON.parse(JSON.stringify(o));
  for (const p of paths) {
    const keys = p.split('.');
    let node = c;
    for (const k of keys.slice(0, -1)) node = node?.[k];
    const last = keys[keys.length - 1];
    const v = node?.[last];
    if (v && typeof v === 'object') for (const k of Object.keys(v)) v[k] = HIDDEN;
    else if (v !== undefined) node[last] = HIDDEN;
  }
  return c;
}

const toYaml = (o: Obj | null | undefined) => (o ? yaml.dump(cleanForDiff(o), { noRefs: true, lineWidth: 120 }) : '');

const objOf = (st: ChangeStep) => (st.op === 'delete' ? st.before : st.after) as Obj | null | undefined;
const isSecretWrite = (st: ChangeStep) => st.op !== 'delete' && objOf(st)?.kind === 'Secret';

/**
 * What a step does, in words. A Secret write depends on whether the Secret
 * exists (undefined: still asking; null: the API server did not say).
 */
export function stepWords(st: ChangeStep, exists?: boolean | null): string {
  const obj = objOf(st);
  const name = obj?.metadata?.name || (obj?.metadata?.generateName ? `${obj.metadata.generateName}…` : '');
  if (obj?.kind === 'Secret' && st.op !== 'delete') {
    const keys = secretKeys(obj);
    const k = `${keys.length === 1 ? 'key' : 'keys'} ${keys.join(', ')}`;
    if (exists === true) return `replace ${k} of Secret ${name} (its other keys stay)`;
    if (exists === false) return `create Secret ${name}`;
    return `create Secret ${name}, or replace ${k} if it exists${exists === undefined ? ' (checking whether it exists…)' : ''}`;
  }
  return `${st.op === 'create' ? 'create' : st.op === 'delete' ? 'delete' : 'change'} ${obj?.kind ?? 'object'} ${name}`;
}

/** Opens the preview; resolves true when applied, false when cancelled. */
export function previewChange(o: ChangeOptions): Promise<boolean> {
  return new Promise(resolve => {
    openDialog(close => (
      <ChangeDialog
        o={o}
        onClose={ok => {
          close();
          resolve(ok);
        }}
      />
    ));
  });
}

function ChangeDialog({ o, onClose }: { o: ChangeOptions; onClose: (ok: boolean) => void }) {
  const t = useTokens();
  const [typed, setTyped] = React.useState('');
  const [busy, setBusy] = React.useState<'validate' | 'apply' | null>(null);
  const [check, setCheck] = React.useState<{ ok: boolean; text: string } | null>(null);
  const subject = (o.op === 'delete' ? o.before : o.after) as Obj;
  const isSecret = subject?.kind === 'Secret';
  const redact = o.redact ?? (isSecret ? ['data', 'stringData'] : []);
  const steps: ChangeStep[] = React.useMemo(
    () => [...(o.others ?? []).filter(x => x.when !== 'after'), { op: o.op, before: o.before, after: o.after }, ...(o.others ?? []).filter(x => x.when === 'after')],
    [o]
  );
  // Whether each Secret the change writes exists (asked once, without reading it).
  const [exists, setExists] = React.useState<Record<number, boolean | null>>({});
  React.useEffect(() => {
    let alive = true;
    steps.forEach((st, i) => {
      const obj = objOf(st);
      if (!isSecretWrite(st) || !obj) return;
      secretExists(obj.metadata.name, obj.metadata.namespace ?? '').then(x => alive && setExists(e => ({ ...e, [i]: x })));
    });
    return () => {
      alive = false;
    };
  }, [steps]);
  const lines = React.useMemo(() => {
    const out: ReturnType<typeof withContext> = [];
    steps.forEach((st, i) => {
      const obj = objOf(st);
      const hide = obj === subject ? redact : obj?.kind === 'Secret' ? ['data', 'stringData'] : [];
      let d: ReturnType<typeof diffLines>;
      if (isSecretWrite(st) && exists[i] === true && obj) {
        // An existing Secret: only its typed keys are written.
        d = diffLines('', yaml.dump(redacted(secretKeysPatch(obj) as unknown as Obj, ['data', 'stringData']), { noRefs: true, lineWidth: 120 }));
      } else {
        const before = st.op === 'create' ? '' : toYaml(redacted(st.before, hide));
        const after = st.op === 'delete' ? '' : toYaml(redacted(st.after, hide));
        d = diffLines(before, after);
      }
      if (steps.length > 1) out.push({ kind: 'gap', text: `${i + 1} of ${steps.length}: ${stepWords(st, exists[i])}` });
      out.push(...(st.op === 'update' ? withContext(d, 4) : d));
    });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [steps, exists]);
  const typedOk = !o.typeToConfirm || typed === o.typeToConfirm;
  const verb = o.op === 'create' ? 'Create' : o.op === 'delete' ? 'Delete' : 'Change';
  const name = subject?.metadata?.name || (subject?.metadata?.generateName ? `${subject.metadata.generateName}…` : '');
  const what = `${subject?.kind ?? 'object'} ${subject?.metadata?.namespace ? `${subject.metadata.namespace}/` : ''}${name}`;
  const mainIndex = (o.others ?? []).filter(x => x.when !== 'after').length;
  const mainWords = isSecretWrite(steps[mainIndex]) ? stepWords(steps[mainIndex], exists[mainIndex]).replace(/^./, c => c.toUpperCase()) : `${verb} ${what}`;

  const writeOne = async (st: ChangeStep, dryRun: boolean, i: number): Promise<Obj | null> => {
    const obj = objOf(st) as Obj;
    if (isSecretWrite(st)) return writeSecretKeys(obj, dryRun, exists[i]).then(() => null);
    // applyChange records the write, so every screen shows it at once (src/api/fresh.ts).
    return (await applyChange(st.op, obj, dryRun, st.before)) as Obj | null;
  };
  /** Writes every step in order; resolves with the main object's answer. */
  const write = async (dryRun: boolean): Promise<Obj | null> => {
    let main: Obj | null = null;
    for (const [i, st] of steps.entries()) {
      const r = await writeOne(st, dryRun, i);
      if (st.op === o.op && st.before === o.before && st.after === o.after) main = r;
    }
    return main;
  };

  const validate = async () => {
    setBusy('validate');
    setCheck(null);
    try {
      await write(true);
      setCheck({ ok: true, text: 'The API server accepted the change (dry run: nothing was stored).' });
    } catch (e) {
      setCheck({ ok: false, text: errorText(e) });
    } finally {
      setBusy(null);
    }
  };
  const apply = async () => {
    setBusy('apply');
    setCheck(null);
    try {
      const result = await runTask(
        {
          title: o.title,
          target: subject ? { kind: subject.kind ?? '', namespace: subject.metadata?.namespace, name: subject.metadata?.name || subject.metadata?.generateName || '' } : undefined,
          detail: `${o.op} ${what}`,
          until: o.until,
          untilFrom: o.untilFrom ? (r: Obj | null) => (r ? o.untilFrom?.(r) : undefined) : undefined,
        },
        () => write(false),
        () => (o.op === 'delete' ? 'Deleted' : o.op === 'create' ? 'Created' : 'Changed')
      );
      o.onDone?.(isSecret ? null : result);
      onClose(true);
    } catch (e) {
      setCheck({ ok: false, text: (e as Error).message });
      setBusy(null);
    }
  };

  return (
    <Dialog open onClose={() => !busy && onClose(false)} maxWidth="md" fullWidth aria-labelledby="cellar-change-title">
      <DialogTitle id="cellar-change-title" sx={{ fontSize: t.type.title }}>
        {o.title}
      </DialogTitle>
      <DialogContent sx={{ display: 'flex', flexDirection: 'column', gap: 1.5 }}>
        {o.warning && <Notice tone={o.danger ? 'err' : 'warn'}>{o.warning}</Notice>}
        {o.consequences && o.consequences.length > 0 && (
          <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: t.type.body, lineHeight: 1.55, maxWidth: '75ch', '& li': { mb: 0.5 } }}>
            {o.consequences.map((c, i) => (
              <li key={i}>{c}</li>
            ))}
          </Box>
        )}
        <Box sx={{ fontSize: t.type.body, color: t.muted }}>
          {mainWords}
          {steps.length > 1 ? `, and ${steps.length - 1} other ${steps.length === 2 ? 'object' : 'objects'} (in the order shown)` : ''} in Kubernetes. {o.note ?? actorNote(subject, o.op)}
        </Box>
        <Box
          component="pre"
          aria-label="Change as YAML"
          tabIndex={0}
          sx={{
            m: 0,
            p: 1.25,
            maxHeight: 360,
            overflow: 'auto',
            fontFamily: t.font.mono,
            fontSize: t.type.small,
            lineHeight: 1.5,
            background: t.sunken,
            border: `1px solid ${t.rule}`,
            borderRadius: `${t.radius.panel}px`,
            '&:focus-visible': { outline: `2px solid ${t.focus}` },
          }}
        >
          {lines.map((l, i) => (
            <Box
              key={i}
              component="div"
              sx={{
                whiteSpace: 'pre',
                px: 0.5,
                color: l.kind === 'gap' ? t.muted : undefined,
                fontStyle: l.kind === 'gap' ? 'italic' : undefined,
                background: l.kind === 'add' ? `${STATE.ok}22` : l.kind === 'del' ? `${STATE.err}22` : undefined,
              }}
            >
              {l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : l.kind === 'gap' ? '  … ' : '  '}
              {l.text}
            </Box>
          ))}
        </Box>
        {check && (
          <Notice tone={check.ok ? 'ok' : 'err'} title={check.ok ? 'Valid' : 'Refused'}>
            {check.text}
          </Notice>
        )}
        {o.typeToConfirm && (
          <TextField
            size="small"
            label={`Type ${o.typeToConfirm} to confirm`}
            value={typed}
            onChange={e => setTyped(e.target.value)}
            autoComplete="off"
            inputProps={{ spellCheck: false }}
          />
        )}
      </DialogContent>
      <DialogActions sx={{ flexWrap: 'wrap', gap: 0.5 }}>
        <Button onClick={() => onClose(false)} color="inherit" disabled={!!busy} sx={{ textTransform: 'none' }}>
          Cancel
        </Button>
        <Button
          onClick={validate}
          disabled={!!busy}
          sx={{ textTransform: 'none' }}
          startIcon={busy === 'validate' ? <CircularProgress size={14} /> : <Icon icon="mdi:check-decagram-outline" width={16} />}
        >
          Validate
        </Button>
        <Button
          onClick={apply}
          disabled={!!busy || !typedOk}
          variant="contained"
          color={o.danger ? 'error' : 'primary'}
          sx={{ textTransform: 'none' }}
          startIcon={busy === 'apply' ? <CircularProgress size={14} color="inherit" /> : undefined}
        >
          {o.action ?? verb}
        </Button>
      </DialogActions>
    </Dialog>
  );
}
