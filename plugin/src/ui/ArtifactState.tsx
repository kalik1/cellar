/*
 * What a view shows while it reads one of Velero's files (src/api/artifacts.ts):
 * reading, the file, or why it could not, way by way, with Retry. Says
 * which way it was read (the storage location, or the Velero CLI in the
 * server pod).
 */

import Box from '@mui/material/Box';
import CircularProgress from '@mui/material/CircularProgress';
import React from 'react';
import { Artifact, ArtifactState, ReasonVia } from '../api/artifacts';
import { Action, Notice } from './kit';
import { useTokens } from './useTokens';

/** The label of a reason; an unexpected error is said as it is, under no way and not as the role. */
const VIA_WORDS: Record<ReasonVia, string | null> = { download: 'Through the storage location', exec: 'With the Velero CLI in the server pod', role: 'Your role', error: null };

export function ArtifactGate({ state, what, children }: { state: ArtifactState; what: string; children: (a: Artifact) => React.ReactNode }) {
  const t = useTokens();
  if (state.loading || (!state.data && !state.error))
    return (
      <Box role="status" sx={{ display: 'flex', gap: 1.5, alignItems: 'center', color: t.muted, fontSize: t.type.body, py: 2 }}>
        <CircularProgress size={16} /> Reading {what}…
      </Box>
    );
  // The role allows no way at all (nothing was tried): say so calmly; trying again would not help.
  if (state.error?.roleOnly)
    return (
      <Notice tone="idle" title={`Your role cannot read ${what}`}>
        {state.error.reasons.map(r => r.text).join(' ')}
      </Notice>
    );
  if (state.error)
    return (
      <Notice tone="warn" title={`Cellar could not read ${what}`} action={<Action onClick={state.reload}>Try again</Action>}>
        <Box component="ul" sx={{ m: 0, pl: 2.5, '& li': { mb: 0.5 } }}>
          {state.error.reasons.map((r, i) => (
            <li key={i}>
              {VIA_WORDS[r.via] && <strong>{VIA_WORDS[r.via]}: </strong>}
              {r.text}
            </li>
          ))}
          {!state.error.reasons.length && <li>Neither way is open to your role.</li>}
        </Box>
      </Notice>
    );
  return <>{children(state.data!)}</>;
}

/** "Read through the storage location" / "Read with the Velero CLI in the server pod", and why not the other way. */
export function ViaNote({ a }: { a: Artifact }) {
  const t = useTokens();
  const why = (a.others ?? []).map(o => o.text).join(' ');
  return (
    <Box component="span" title={why || undefined} sx={{ fontSize: t.type.small, color: t.muted, maxWidth: '75ch', display: 'inline-block' }}>
      {a.via === 'download' ? 'Read through the storage location.' : 'Read with the Velero CLI in the server pod.'}
      {why && ` ${a.via === 'download' ? 'Not with the CLI' : 'Not through the storage location'}: ${why}`}
    </Box>
  );
}
