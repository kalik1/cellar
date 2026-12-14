/*
 * Schedules (protection plans). Pending: replace this file; keep the
 * default export and ViewProps (a: schedule name or "new").
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { Placeholder } from '../../ui/Placeholder';

export default function SchedulesView(props: ViewProps) {
  return (
    <Placeholder
      title={props.a === 'new' ? 'New protection plan' : props.a ? `Schedule ${props.a}` : 'Schedules'}
      intro="A schedule backs up what you choose at the times you choose, and keeps each backup for as long as you say."
      items={[
        'The week clock: seven days by 24 hours, each schedule’s runs as ticks, overlaps visible',
        'Every schedule with its next runs, last run and missed runs, paused or not',
        'Create, edit, pause, resume and delete, with the full form of every Schedule field',
        'Back up now from a schedule, protection plans such as hourly snapshots kept a day plus nightly copies kept 30 days',
      ]}
    />
  );
}
