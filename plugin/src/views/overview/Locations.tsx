/*
 * The storage locations in short: the route from this cluster to the
 * bucket, the last validation, and where it is (inside or outside this
 * cluster). The Locations screen has the rest.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { usePlaces } from '../../api/derived';
import { useVelero } from '../../api/velero';
import { clip, relative } from '../../model/format';
import { locationPhase } from '../../model/phase';
import { hrefFor, locationHref } from '../../shell/nav';
import { LinkAction, Mono, Panel, RLink } from '../../ui/kit';
import { Chip } from '../../ui/Mark';
import { PlaceLabel } from '../../ui/Place';
import { useTokens } from '../../ui/useTokens';

export function LocationsSummary({ now }: { now: number }) {
  const t = useTokens();
  const v = useVelero();
  const places = usePlaces();
  const list = [...v.locations.items].sort((a, b) => Number(!!b.spec?.default) - Number(!!a.spec?.default) || a.metadata.name.localeCompare(b.metadata.name));
  return (
    <Panel title="Storage locations" dense actions={<RLink to={hrefFor('locations')}>All locations</RLink>}>
      {!list.length ? (
        <Box sx={{ p: 2, fontSize: t.type.body, color: t.muted }}>
          <p style={{ marginTop: 0 }}>No storage location yet: Velero has nowhere to keep backups.</p>
          <LinkAction to={hrefFor('locations', 'new')} variant="contained">
            Add storage location
          </LinkAction>
        </Box>
      ) : (
        list.map((l, i) => {
          const p = locationPhase(l);
          const bucket = [l.spec?.objectStorage?.bucket, l.spec?.objectStorage?.prefix].filter(Boolean).join('/');
          const endpoint = l.spec?.config?.s3Url ?? (l.spec?.provider === 'aws' ? `AWS S3 ${l.spec?.config?.region ?? ''}`.trim() : l.spec?.provider);
          const validated = l.status?.lastValidationTime ? Date.parse(l.status.lastValidationTime) : null;
          return (
            <Box key={l.metadata.uid ?? l.metadata.name} sx={{ px: 2, py: 1.25, borderTop: i ? `1px solid ${t.rule}` : 'none', display: 'flex', flexDirection: 'column', gap: 0.5 }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, flexWrap: 'wrap' }}>
                <RLink to={locationHref(l.metadata.name)}>
                  <Mono>{l.metadata.name}</Mono>
                </RLink>
                {l.spec?.default && (
                  <Box component="span" sx={{ fontSize: t.type.small, color: t.muted }}>
                    default
                  </Box>
                )}
                {l.spec?.accessMode === 'ReadOnly' && (
                  <Box component="span" sx={{ fontSize: t.type.small, color: t.muted }}>
                    read-only
                  </Box>
                )}
                <Box sx={{ flex: 1 }} />
                <Chip tone={p.tone}>{p.word}</Chip>
              </Box>
              <Box sx={{ fontSize: t.type.small, color: t.muted, overflowWrap: 'anywhere' }}>
                This cluster, then <Mono>{endpoint}</Mono>, bucket <Mono>{bucket || '—'}</Mono>
                {validated ? `, checked ${relative(validated, now)}` : ''}
              </Box>
              {p.tone === 'err' && l.status?.message && (
                <Box title={l.status.message} sx={{ fontSize: t.type.small, color: 'error.main', overflowWrap: 'anywhere' }}>
                  {clip(l.status.message, 220)}
                </Box>
              )}
              <PlaceLabel place={places.get(l.metadata.name)} withMeaning />
            </Box>
          );
        })
      )}
    </Panel>
  );
}
