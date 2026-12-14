/*
 * Activity: every operation started from Cellar. Pending: replace this
 * file; keep the default export and ViewProps. The tasks are in
 * useTasks() (src/api/tasks.ts).
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function ActivityView() {
  return (
    <Placeholder
      title="Activity"
      intro="Every operation started from Cellar in this browser, with Velero's answer."
      items={['Each task with its target, outcome, duration and message', 'Filter by kind and outcome, clear finished tasks']}
    />
  );
}
