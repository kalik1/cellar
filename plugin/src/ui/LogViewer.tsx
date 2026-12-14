/*
 * A Velero log (logrus text) for people: each line's time, level and
 * message, filters by level and words, the other fields on demand, save
 * as a file. Shared by backups and restores.
 */

import Box from '@mui/material/Box';
import FormControlLabel from '@mui/material/FormControlLabel';
import MenuItem from '@mui/material/MenuItem';
import Switch from '@mui/material/Switch';
import TextField from '@mui/material/TextField';
import React from 'react';
import { saveFile } from '../api/artifacts';
import { parseLogLine } from '../model/artifacts';
import { Action, Toolbar } from './kit';
import { STATE, stateText, tabular } from './tokens';
import { useTokens } from './useTokens';

const RANK: Record<string, number> = { trace: 0, debug: 1, info: 2, warning: 3, warn: 3, error: 4, fatal: 5, panic: 5 };
const LIMIT = 3000;

export function LogViewer({ text, fileName }: { text: string; fileName: string }) {
  const t = useTokens();
  const lines = React.useMemo(() => text.split('\n').filter(Boolean).map(parseLogLine), [text]);
  const [level, setLevel] = React.useState('info');
  const [q, setQ] = React.useState('');
  const [fields, setFields] = React.useState(false);
  const [all, setAll] = React.useState(false);
  const min = RANK[level] ?? 0;
  const ql = q.trim().toLowerCase();
  const shown = lines.filter(l => (RANK[l.level ?? 'info'] ?? 2) >= min && (!ql || l.raw.toLowerCase().includes(ql)));
  const visible = all ? shown : shown.slice(-LIMIT);
  const counts = { warn: lines.filter(l => RANK[l.level ?? ''] === 3).length, err: lines.filter(l => (RANK[l.level ?? ''] ?? 0) >= 4).length };
  return (
    <Box sx={{ border: `1px solid ${t.rule}`, borderRadius: `${t.radius.panel}px`, background: t.surface }}>
      <Toolbar sx={{ gap: 1.5 }}>
        <TextField select size="small" label="Show" value={level} onChange={e => setLevel(e.target.value)} sx={{ minWidth: 190 }}>
          <MenuItem value="debug">Everything</MenuItem>
          <MenuItem value="info">Information and up</MenuItem>
          <MenuItem value="warning">Warnings and errors ({counts.warn + counts.err})</MenuItem>
          <MenuItem value="error">Errors only ({counts.err})</MenuItem>
        </TextField>
        <TextField size="small" label="Search" value={q} onChange={e => setQ(e.target.value)} inputProps={{ spellCheck: false }} sx={{ minWidth: 220 }} />
        <FormControlLabel control={<Switch size="small" checked={fields} onChange={e => setFields(e.target.checked)} />} label={<Box sx={{ fontSize: t.type.body }}>Every field</Box>} />
        <Box sx={{ flex: 1 }} />
        <Box sx={{ fontSize: t.type.small, color: t.muted, ...tabular }}>
          {shown.length} of {lines.length} lines
        </Box>
        <Action icon="mdi:tray-arrow-down" onClick={() => saveFile(fileName, text)}>
          Save the log
        </Action>
      </Toolbar>
      {!all && shown.length > LIMIT && (
        <Box sx={{ px: 1.5, py: 0.75, fontSize: t.type.small, color: t.muted }}>
          The last {LIMIT} lines.{' '}
          <Box component="button" onClick={() => setAll(true)} sx={{ all: 'unset', cursor: 'pointer', color: t.accent, fontWeight: 600, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
            Show all {shown.length}
          </Box>
        </Box>
      )}
      <Box component="ol" tabIndex={0} aria-label="Log lines" sx={{ m: 0, p: 0, listStyle: 'none', maxHeight: '65vh', overflow: 'auto', fontFamily: t.font.mono, fontSize: t.type.small, '&:focus-visible': { outline: `2px solid ${t.focus}` } }}>
        {visible.map((l, i) => {
          const r = RANK[l.level ?? 'info'] ?? 2;
          const tone = r >= 4 ? 'err' : r === 3 ? 'warn' : null;
          return (
            <Box
              component="li"
              key={i}
              sx={{ display: 'flex', gap: 1.5, px: 1.5, py: 0.25, borderTop: `1px solid ${t.rule}`, background: tone ? t.tint[tone] : undefined, borderLeft: `3px solid ${tone ? STATE[tone] : 'transparent'}` }}
            >
              <Box component="span" sx={{ color: t.muted, flex: 'none', ...tabular }}>
                {l.time ? new Date(l.time).toLocaleTimeString() : ''}
              </Box>
              <Box component="span" sx={{ flex: 'none', width: 52, color: tone ? stateText(tone, t.dark) : t.muted }}>
                {l.level ?? ''}
              </Box>
              <Box component="span" sx={{ minWidth: 0, overflowWrap: 'anywhere', whiteSpace: 'pre-wrap' }}>
                {l.msg}
                {fields && Object.keys(l.fields).length > 0 && (
                  <Box component="span" sx={{ color: t.muted }}>
                    {' '}
                    {Object.entries(l.fields)
                      .map(([k, v]) => `${k}=${v}`)
                      .join(' ')}
                  </Box>
                )}
              </Box>
            </Box>
          );
        })}
        {!visible.length && <Box sx={{ p: 2, color: t.muted, fontFamily: 'inherit' }}>No line matches.</Box>}
      </Box>
    </Box>
  );
}
