/*
 * The Locations band (DESIGN.md §5): the route from this cluster to the
 * bucket. This cluster, then the endpoint the server writes to, then the
 * bucket and prefix, drawn inside the cluster's outline when the store is
 * served by the cluster (it protects from mistakes, not from losing the
 * cluster) and outside it when it is elsewhere; "cannot tell" is said, never
 * guessed. A broken route (Unavailable) is dashed garnet with Velero's
 * message.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { LocationPlace, WHERE_MEANING, WHERE_WORDS } from '../../model/durability';
import { relative } from '../../model/format';
import { locationPhase } from '../../model/phase';
import { BackupStorageLocation } from '../../model/types';
import { Glyph } from '../../ui/Mark';
import { WHERE_TONE } from '../../ui/Place';
import { STATE, tabular } from '../../ui/tokens';
import { useTokens } from '../../ui/useTokens';

function Node({ title, sub, mono }: { title: React.ReactNode; sub?: React.ReactNode; mono?: boolean }) {
  const t = useTokens();
  return (
    <Box sx={{ border: `1px solid ${t.vaultEdge}`, borderRadius: '4px', px: 1.25, py: 0.75, minWidth: 0, maxWidth: 360, background: 'rgba(255,255,255,0.03)' }}>
      <Box sx={{ fontFamily: mono ? t.font.mono : undefined, fontSize: '0.875rem', color: t.vaultText, overflowWrap: 'anywhere' }}>{title}</Box>
      {sub && <Box sx={{ fontSize: t.type.small, color: t.vaultMuted, overflowWrap: 'anywhere' }}>{sub}</Box>}
    </Box>
  );
}

function Link({ broken }: { broken: boolean }) {
  const t = useTokens();
  return (
    <Box aria-hidden sx={{ position: 'relative', flex: '1 1 24px', minWidth: 24, maxWidth: 120, alignSelf: 'center', height: 14 }}>
      <Box sx={{ position: 'absolute', left: 0, right: 0, top: 7, borderTop: broken ? `1.5px dashed ${STATE.err}` : `1.5px solid ${t.vaultText}` }} />
      {broken && (
        <Box sx={{ position: 'absolute', left: '50%', top: 0, transform: 'translateX(-50%)', background: t.vault, px: 0.25, lineHeight: 0 }}>
          <Glyph tone="err" size={12} />
        </Box>
      )}
    </Box>
  );
}

/** Where the server writes: the endpoint host, or the cloud. */
export function endpointOf(l: BackupStorageLocation): { title: string; sub?: string } {
  const c = l.spec?.config ?? {};
  if (c.s3Url) {
    try {
      const u = new URL(c.s3Url);
      return { title: u.host, sub: u.protocol === 'https:' ? 'https' : 'http, not encrypted' };
    } catch {
      return { title: c.s3Url };
    }
  }
  if (['aws', 'velero.io/aws'].includes(l.spec?.provider ?? '')) return { title: 'Amazon S3', sub: c.region ? `region ${c.region}` : undefined };
  return { title: l.spec?.provider ?? 'unknown provider' };
}

export function RouteView({ l, place, now, compact }: { l: BackupStorageLocation; place: LocationPlace | undefined; now: number; compact?: boolean }) {
  const t = useTokens();
  const where = place?.where ?? 'unknown';
  const broken = l.status?.phase === 'Unavailable';
  const ep = endpointOf(l);
  const bucket = l.spec?.objectStorage?.bucket ?? '—';
  const prefix = l.spec?.objectStorage?.prefix;
  const inside = where === 'inside';
  const cluster = <Node title="This cluster" sub={compact ? undefined : 'Velero’s server'} />;
  const endpoint = <Node title={ep.title} sub={ep.sub} mono />;
  const store = <Node title={prefix ? `${bucket}/${prefix}` : bucket} sub={compact ? undefined : prefix ? 'bucket and prefix' : 'bucket'} mono />;
  return (
    <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: { xs: 'wrap', md: 'nowrap' }, ...tabular }}>
      <Box
        sx={{
          display: 'flex',
          alignItems: 'center',
          gap: 1,
          border: `1px dashed ${t.vaultMuted}`,
          borderRadius: '6px',
          p: 1,
          pt: 2.25,
          position: 'relative',
          flex: inside ? '1 1 auto' : '0 0 auto',
          minWidth: 0,
          flexWrap: 'wrap',
        }}
      >
        <Box sx={{ position: 'absolute', top: 2, left: 8, fontSize: '0.6875rem', color: t.vaultMuted }}>this cluster</Box>
        {cluster}
        {inside && (
          <>
            <Link broken={broken} />
            {endpoint}
            <Link broken={broken} />
            {store}
          </>
        )}
      </Box>
      {!inside && (
        <>
          <Link broken={broken} />
          {where === 'unknown' && (
            <Box sx={{ fontSize: '0.6875rem', color: t.vaultMuted, alignSelf: 'center', whiteSpace: 'nowrap' }} title={place?.reason}>
              inside or not?
            </Box>
          )}
          {endpoint}
          <Link broken={broken} />
          {store}
        </>
      )}
      {!compact && <Box sx={{ flex: 1 }} />}
      {compact && <RouteVerdict l={l} place={place} now={now} compact />}
    </Box>
  );
}

/** The verdict next to a route: where it is and whether it was reached. */
export function RouteVerdict({ l, place, now, compact }: { l: BackupStorageLocation; place: LocationPlace | undefined; now: number; compact?: boolean }) {
  const t = useTokens();
  const where = place?.where ?? 'unknown';
  const p = locationPhase(l);
  const checked = l.status?.lastValidationTime ? Date.parse(l.status.lastValidationTime) : null;
  return (
    <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25, minWidth: compact ? 200 : undefined, ml: compact ? 1 : 0 }}>
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, fontSize: compact ? t.type.body : t.type.section, fontWeight: 600, color: t.vaultText }}>
        <Glyph tone={WHERE_TONE[where]} size={compact ? 9 : 11} />
        {WHERE_WORDS[where]}
      </Box>
      {!compact && <Box sx={{ fontSize: t.type.body, color: t.vaultMuted }}>{where === 'unknown' && place ? `${WHERE_MEANING.unknown}: ${place.reason}.` : `${WHERE_MEANING[where]}${place?.reason ? ` (${place.reason})` : ''}.`}</Box>}
      <Box sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, fontSize: t.type.small, color: p.tone === 'err' ? STATE.err : t.vaultMuted }}>
        <Glyph tone={p.tone} size={8} />
        {p.word}
        {checked ? `, checked ${relative(checked, now)}` : ''}
      </Box>
    </Box>
  );
}
