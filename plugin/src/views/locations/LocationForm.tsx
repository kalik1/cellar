/*
 * The full form of a storage location: every spec field of a
 * BackupStorageLocation, and every config key the AWS plugin v1.15.0
 * reads (src/model/locationSpec.ts), in plain words with Velero's names
 * under the Kubernetes details switch. Credentials and a CA certificate
 * typed here are written as Secrets with the location, blind; Cellar never
 * reads them back. Empty config values that matter (checksumAlgorithm "")
 * are kept as written.
 */

import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import React from 'react';
import { useVelero } from '../../api/velero';
import { setAt } from '../../model/backupSpec';
import { AWS_CONFIG, AWS_KEYS, AWS_PROVIDERS, ConfigKey } from '../../model/locationSpec';
import { BackupStorageLocation } from '../../model/types';
import { DurationInput, Field, FormSection, KeyValueInput, RadioRows, SelectInput, TextInput } from '../../ui/form';
import { Action, Mono, Notice } from '../../ui/kit';
import { useTokens } from '../../ui/useTokens';

export interface Typed {
  /** New credentials typed in the form (written to a Secret, never shown again). */
  accessKeyId: string;
  secretAccessKey: string;
  /** A CA certificate pasted in the form (written to a Secret named by caCertRef). */
  caPem: string;
}

export const NO_TYPED: Typed = { accessKeyId: '', secretAccessKey: '', caPem: '' };

function ConfigField({ k, value, onChange, problem }: { k: ConfigKey; value: string | undefined; onChange: (v: string | undefined) => void; problem: string | null }) {
  const id = `lf-${k.key}`;
  return (
    <Field label={k.words} field={`spec.config.${k.key}`} help={k.help} problem={problem} id={id}>
      {k.readOnly ? (
        <Box sx={{ fontSize: '0.875rem' }}>{value ? <Mono>{value}</Mono> : 'set by Velero'}</Box>
      ) : k.kind === 'bool' ? (
        <SelectInput
          id={id}
          value={value}
          onChange={onChange}
          empty="Not set (false)"
          options={[
            { value: 'true', label: 'true' },
            { value: 'false', label: 'false' },
          ]}
        />
      ) : k.kind === 'select' ? (
        <SelectInput
          id={id}
          // "" is a real value here (checksumAlgorithm): shown as its own choice, distinct from not set.
          value={value === '' ? '__none__' : value}
          onChange={x => onChange(x === '__none__' ? '' : x)}
          empty="Not set (the plugin's default)"
          options={(k.options ?? []).map(o => ({ value: o.value === '' ? '__none__' : o.value, label: o.label }))}
        />
      ) : (
        <TextInput id={id} value={value} onChange={onChange} mono width={480} />
      )}
    </Field>
  );
}

export function LocationForm({ value, onChange, typed, setTyped, isNew, problem }: { value: BackupStorageLocation; onChange: (l: BackupStorageLocation) => void; typed: Typed; setTyped: (t: Typed) => void; isNew: boolean; problem: (field: string) => string | null }) {
  const t = useTokens();
  const v = useVelero();
  const spec = value.spec ?? {};
  const config = spec.config ?? {};
  const isAws = AWS_PROVIDERS.includes(spec.provider ?? '');
  const set = (path: string, x: unknown) => onChange(setAt(value, path, x));
  const setConfig = (k: string, x: string | undefined) => {
    const next: Record<string, string> = { ...config };
    if (x === undefined) delete next[k];
    else next[k] = x;
    onChange({ ...value, spec: { ...spec, config: next } });
  };
  const others = Object.fromEntries(Object.entries(config).filter(([k]) => !isAws || !AWS_KEYS.includes(k)));
  const section = (s: ConfigKey['section']) => AWS_CONFIG.filter(k => k.section === s && (!k.readOnly || config[k.key] !== undefined));
  const otherDefault = v.locations.items.find(l => l.spec?.default && l.metadata.name !== value.metadata.name);
  return (
    <Box>
      <FormSection title="Where">
        <Field label="Provider" field="spec.provider" help="The plugin that stores the backups. Cellar's forms know the AWS plugin (Amazon S3 and S3-compatible stores); another provider's settings are edited as keys and values." problem={problem('spec.provider')}>
          {isNew ? (
            <TextInput value={spec.provider} onChange={x => set('spec.provider', x)} mono width={240} />
          ) : (
            <Mono>{spec.provider}</Mono>
          )}
        </Field>
        <Field label="Bucket" field="spec.objectStorage.bucket" problem={problem('spec.objectStorage.bucket')} id="lf-bucket">
          <TextInput id="lf-bucket" value={spec.objectStorage?.bucket} onChange={x => set('spec.objectStorage.bucket', x)} mono width={360} />
        </Field>
        <Field label="Prefix" field="spec.objectStorage.prefix" help="A folder in the bucket, to share one bucket between clusters or locations. Two locations must never share bucket and prefix." problem={problem('spec.objectStorage.prefix')} id="lf-prefix">
          <TextInput id="lf-prefix" value={spec.objectStorage?.prefix} onChange={x => set('spec.objectStorage.prefix', x)} mono width={360} />
        </Field>
        {isAws && section('where').map(k => <ConfigField key={k.key} k={k} value={config[k.key]} onChange={x => setConfig(k.key, x)} problem={problem(`spec.config.${k.key}`)} />)}
        <Field
          label="CA certificate"
          field="spec.objectStorage.caCertRef"
          help="For an endpoint with a certificate of your own CA: a Secret in Velero's namespace holding it (PEM). Paste one to have Cellar write that Secret."
        >
          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 1, maxWidth: 560 }}>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              <TextField size="small" label="Secret" value={spec.objectStorage?.caCertRef?.name ?? ''} onChange={e => set('spec.objectStorage.caCertRef', e.target.value ? { ...(spec.objectStorage?.caCertRef ?? { key: 'ca.crt' }), name: e.target.value } : undefined)} inputProps={{ spellCheck: false }} />
              <TextField size="small" label="Key" value={spec.objectStorage?.caCertRef?.key ?? ''} disabled={!spec.objectStorage?.caCertRef} onChange={e => set('spec.objectStorage.caCertRef.key', e.target.value)} inputProps={{ spellCheck: false }} />
            </Box>
            <TextField
              size="small"
              multiline
              minRows={2}
              label="Paste a CA certificate (PEM), optional"
              value={typed.caPem}
              onChange={e => {
                setTyped({ ...typed, caPem: e.target.value });
                if (e.target.value.trim() && !spec.objectStorage?.caCertRef) set('spec.objectStorage.caCertRef', { name: `${value.metadata.name || 'location'}-ca`, key: 'ca.crt' });
              }}
              inputProps={{ spellCheck: false, style: { fontFamily: t.font.mono, fontSize: t.type.small } }}
            />
          </Box>
        </Field>
        {spec.objectStorage?.caCert && (
          <Field label="CA certificate (old field)" field="spec.objectStorage.caCert">
            <Notice tone="idle">
              Set as base64 in the location itself; Velero prefers a Secret (caCertRef) since 1.18. <Action onClick={() => set('spec.objectStorage.caCert', undefined)}>Remove it</Action>
            </Notice>
          </Field>
        )}
      </FormSection>

      <FormSection title="Credentials" intro="Velero reads them from a Secret in its namespace, in the AWS credentials file format. Cellar writes them and never reads them back.">
        <Field label="Secret" field="spec.credential" help="Its name and key. Empty: Velero uses the credentials its server was installed with (cloud-credentials).">
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <TextField size="small" label="Secret" value={spec.credential?.name ?? ''} onChange={e => set('spec.credential', e.target.value ? { key: spec.credential?.key ?? 'cloud', name: e.target.value } : undefined)} inputProps={{ spellCheck: false, id: 'lf-cred-name' }} />
            <TextField size="small" label="Key" value={spec.credential?.key ?? ''} disabled={!spec.credential} onChange={e => set('spec.credential.key', e.target.value)} inputProps={{ spellCheck: false }} />
          </Box>
        </Field>
        <Field label={isNew ? 'Access key' : 'New access key'} help={isNew ? 'Written in the Secret above when the location is created.' : 'Leave empty to keep the current ones. Typed, they replace the key of its Secret, or, when other locations share that Secret, go in a Secret of its own (as Replace credentials on the location page does).'}>
          <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
            <TextField size="small" label="Access key ID" value={typed.accessKeyId} onChange={e => setTyped({ ...typed, accessKeyId: e.target.value })} autoComplete="off" inputProps={{ spellCheck: false, id: 'lf-ak' }} />
            <TextField size="small" label="Secret access key" type="password" value={typed.secretAccessKey} onChange={e => setTyped({ ...typed, secretAccessKey: e.target.value })} autoComplete="new-password" inputProps={{ spellCheck: false, id: 'lf-sk' }} />
          </Box>
        </Field>
        {isAws && section('credentials').map(k => <ConfigField key={k.key} k={k} value={config[k.key]} onChange={x => setConfig(k.key, x)} problem={problem(`spec.config.${k.key}`)} />)}
      </FormSection>

      {isAws && (
        <FormSection title="Encryption and tags">
          {[...section('encryption'), ...section('objects')].map(k => (
            <ConfigField key={k.key} k={k} value={config[k.key]} onChange={x => setConfig(k.key, x)} problem={problem(`spec.config.${k.key}`)} />
          ))}
        </FormSection>
      )}

      <FormSection title={isAws ? 'Other settings' : 'Settings'} intro={isAws ? 'Keys the AWS plugin does not know make it refuse the location.' : 'The config keys of this provider’s plugin.'}>
        <Field label="Keys and values" field="spec.config">
          <KeyValueInput
            value={others}
            onChange={x => onChange({ ...value, spec: { ...spec, config: { ...Object.fromEntries(Object.entries(config).filter(([k]) => isAws && AWS_KEYS.includes(k))), ...(x ?? {}) } } })}
          />
        </Field>
      </FormSection>

      <FormSection title="How Velero uses it">
        <Field
          label="Default"
          field="spec.default"
          help={otherDefault ? `Backups and schedules that name no location go to the default; now ${otherDefault.metadata.name}, which stops being the default if this one is.` : 'Backups and schedules that name no location go to the default.'}
        >
          <FormControlLabel control={<Switch checked={!!spec.default} onChange={e => set('spec.default', e.target.checked || undefined)} />} label={spec.default ? 'The default location' : 'Not the default'} />
        </Field>
        <Field label="Access" field="spec.accessMode">
          <RadioRows<'ReadWrite' | 'ReadOnly'>
            name="lf-access"
            label="Access"
            value={(spec.accessMode as 'ReadWrite' | 'ReadOnly') ?? 'ReadWrite'}
            onChange={x => set('spec.accessMode', x)}
            choices={[
              { value: 'ReadWrite', title: 'Read and write', text: 'Velero keeps new backups there and deletes expired ones.' },
              {
                value: 'ReadOnly',
                title: 'Read only',
                text: "Velero only lists and restores the backups there: for restoring another cluster's backups (a migration, a disaster) without touching them. It writes no backup, deletes none.",
              },
            ]}
          />
        </Field>
        <Field label="Check it every" field="spec.validationFrequency" help="How often Velero checks it can reach the bucket (Available, Unavailable). The server's default: 1 minute; 0 never checks." problem={problem('spec.validationFrequency')}>
          <DurationInput value={spec.validationFrequency} onChange={x => set('spec.validationFrequency', x)} placeholder="1m" presets={[{ label: '1 minute', value: '1m0s' }, { label: '10 minutes', value: '10m0s' }]} />
        </Field>
        <Field
          label="List new backups every"
          field="spec.backupSyncPeriod"
          help="How often Velero lists the backups in the bucket and adds those missing in the cluster (made by another cluster, or whose record was deleted). The server's default: 1 minute; 0 turns it off."
          problem={problem('spec.backupSyncPeriod')}
        >
          <DurationInput value={spec.backupSyncPeriod} onChange={x => set('spec.backupSyncPeriod', x)} placeholder="1m" presets={[{ label: '1 minute', value: '1m0s' }, { label: 'Off', value: '0s' }]} />
        </Field>
      </FormSection>
    </Box>
  );
}
