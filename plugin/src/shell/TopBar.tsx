/*
 * The top bar: the mark in the protection colour, Velero's version, the
 * default storage location and its state, the live stamp and refresh; a
 * namespace picker when several Velero servers run; below it the views.
 */

import Box from '@mui/material/Box';
import MenuItem from '@mui/material/MenuItem';
import Select from '@mui/material/Select';
import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Typography from '@mui/material/Typography';
import React from 'react';
import { useLiveStamp, useVelero } from '../api/velero';
import { summarize } from '../model/badge';
import { locationPhase } from '../model/phase';
import { Action, IconAction, Mono, RLink } from '../ui/kit';
import { ArchMark, StateLabel } from '../ui/Mark';
import { tabular } from '../ui/tokens';
import { useTokens } from '../ui/useTokens';
import { hrefFor, locationHref, useNav } from './nav';
import { viewsFor } from './routes';
import { useClusterNamespace } from './settings';

/** "Live", "Updated 12 s ago", or the last error, refreshed every 5 s. */
export function LiveStamp() {
  const t = useTokens();
  const live = useLiveStamp();
  const [, tick] = React.useReducer((x: number) => x + 1, 0);
  React.useEffect(() => {
    const id = window.setInterval(tick, 5000);
    return () => window.clearInterval(id);
  }, []);
  if (!live.at && !live.error) return null;
  const s = Math.max(0, Math.round((Date.now() - live.at) / 1000));
  return (
    <Box component="span" role="status" title={live.error ?? undefined} sx={{ fontSize: t.type.small, color: live.error ? 'error.main' : t.muted, ...tabular }}>
      {live.error ? `Last update failed (data from ${s} s ago)` : s < 5 ? 'Live' : `Live ${s} s ago`}
    </Box>
  );
}

export function TopBar() {
  const t = useTokens();
  const nav = useNav();
  const v = useVelero();
  const [, choose] = useClusterNamespace(v.cluster);
  const ready = v.install.status === 'ready';
  const sum = summarize(v.backups.items, v.locations.items, Date.now());
  const def = v.defaultLocation;
  const candidates = v.install.status === 'ready' ? v.install.candidates : [];
  // A namespace typed by the user (Cellar found no server): say so, and offer to look again on its own.
  const typed = v.install.status === 'ready' && v.install.foundBy === 'setting' && !candidates.includes(v.ns);
  return (
    <Box component="header" sx={{ background: t.surface, borderBottom: `1px solid ${t.rule}` }}>
      <Box sx={{ display: 'flex', alignItems: 'center', columnGap: 2, rowGap: 0.5, px: { xs: 1.5, md: 3 }, pt: 1.25, pb: 0.5, flexWrap: 'wrap' }}>
        <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
          <ArchMark size={24} tone={ready && v.backups.loaded ? sum.tone : undefined} stroke={t.dark ? '#9AABA3' : '#5E6E67'} />
          <Typography component="span" sx={{ fontSize: '1.0625rem', fontWeight: 700 }}>
            Cellar
          </Typography>
        </Box>
        {ready && (
          <Box sx={{ display: 'flex', alignItems: 'center', columnGap: 2, rowGap: 0.5, minWidth: 0, flexWrap: 'wrap', fontSize: t.type.body }}>
            {v.server.version && (
              <Typography component="span" sx={{ fontSize: t.type.body, color: t.muted }} noWrap>
                Velero {v.server.version}
              </Typography>
            )}
            {candidates.length > 1 ? (
              <Select
                size="small"
                value={v.ns}
                onChange={e => choose(String(e.target.value))}
                aria-label="Velero namespace"
                sx={{ fontSize: t.type.body, '& .MuiSelect-select': { py: 0.25 } }}
              >
                {candidates.map(ns => (
                  <MenuItem key={ns} value={ns}>
                    Velero in {ns}
                  </MenuItem>
                ))}
              </Select>
            ) : typed ? (
              <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75 }}>
                <Box component="span" sx={{ color: t.muted }}>
                  Velero in <Mono>{v.ns}</Mono>, as you typed it
                </Box>
                <Action variant="text" onClick={() => choose('')}>
                  Find Velero on its own
                </Action>
              </Box>
            ) : null}
            {v.locations.loaded &&
              (def ? (
                <Box component="span" sx={{ display: 'inline-flex', alignItems: 'center', gap: 0.75, minWidth: 0 }}>
                  <Box component="span" sx={{ color: t.muted }}>
                    Default location
                  </Box>
                  <RLink to={locationHref(def.metadata.name)}>
                    <Mono>{def.metadata.name}</Mono>
                  </RLink>
                  <StateLabel tone={locationPhase(def).tone}>{locationPhase(def).word}</StateLabel>
                </Box>
              ) : (
                <Box component="span" sx={{ color: t.muted }}>
                  No default location
                </Box>
              ))}
          </Box>
        )}
        <Box sx={{ flex: 1 }} />
        <LiveStamp />
        <IconAction icon="mdi:refresh" label="Read everything again" onClick={() => v.refresh()} />
      </Box>
      {ready && (
        <Tabs
          value={nav.view}
          variant="scrollable"
          scrollButtons="auto"
          aria-label="Cellar views"
          sx={{
            px: { xs: 0.5, md: 2 },
            minHeight: 40,
            '& .MuiTab-root': { minHeight: 40, textTransform: 'none', fontSize: t.type.body, px: 1.5, minWidth: 0 },
            '& .MuiTab-root.Mui-focusVisible': { outline: `2px solid ${t.focus}`, outlineOffset: -2 },
          }}
        >
          {viewsFor(v.capabilities).map(tab => (
            <Tab
              key={tab.view}
              value={tab.view}
              label={tab.label}
              component="a"
              href={hrefFor(tab.view)}
              onClick={(e: React.MouseEvent) => {
                if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
                e.preventDefault();
                nav.go(tab.view);
              }}
            />
          ))}
        </Tabs>
      )}
    </Box>
  );
}
