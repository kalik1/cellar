/*
 * A view that is not built yet: its title, what it will show, and where
 * the same facts are today. Each src/views/<area>/index.tsx that still
 * renders this is pending (cellar-a-notes.md lists them).
 */

import Box from '@mui/material/Box';
import React from 'react';
import { Notice, Page } from './kit';
import { useTokens } from './useTokens';

export function Placeholder({ title, intro, items, children }: { title: string; intro: string; items: string[]; children?: React.ReactNode }) {
  const t = useTokens();
  return (
    <Page title={title} subtitle={intro}>
      <Notice tone="idle" icon="mdi:hammer-wrench" title="This screen is not built yet">
        <p>It will show:</p>
        <Box component="ul" sx={{ m: 0, pl: 2.5, fontSize: t.type.body, '& li': { mb: 0.25 } }}>
          {items.map(i => (
            <li key={i}>{i}</li>
          ))}
        </Box>
      </Notice>
      {children}
    </Page>
  );
}
