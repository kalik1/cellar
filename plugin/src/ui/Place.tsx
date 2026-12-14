/*
 * Where a recovery point lives, in words and a glyph: outside this cluster
 * (kept), inside it (needs a look: it protects from mistakes, not from
 * losing the cluster), or Cellar cannot tell.
 */

import Box from '@mui/material/Box';
import React from 'react';
import { LocationPlace, Where, WHERE_MEANING, WHERE_WORDS } from '../model/durability';
import { Tone } from '../model/phase';
import { StateLabel } from './Mark';

export const WHERE_TONE: Record<Where, Tone> = { outside: 'ok', inside: 'warn', unknown: 'idle' };

export function PlaceLabel({ place, withMeaning }: { place: LocationPlace | undefined; withMeaning?: boolean }) {
  const where = place?.where ?? 'unknown';
  return (
    <Box component="span" sx={{ display: 'inline-flex', flexDirection: 'column', minWidth: 0 }}>
      <StateLabel tone={WHERE_TONE[where]} title={place?.reason}>
        {WHERE_WORDS[where]}
      </StateLabel>
      {withMeaning && (
        <Box component="span" sx={{ fontSize: '0.75rem', color: 'text.secondary', pl: '17px' }}>
          {where === 'unknown' && place ? `${place.reason}` : WHERE_MEANING[where]}
        </Box>
      )}
    </Box>
  );
}
