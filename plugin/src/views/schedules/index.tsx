/*
 * Schedules and protection plans:
 *
 *   /backup/schedules                         the week clock, plans, every schedule
 *   /backup/schedules/new                     a new protection plan (?mode=schedule: one schedule, every field)
 *   /backup/schedules/plan/<plan>             a plan: its schedules edited, paused, deleted together
 *   /backup/schedules/<name>[/runs]           a schedule's page ("runs" for one named new or plan)
 *   /backup/schedules/<name>/edit             edit it
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { NewPlan, PlanPage } from './PlanFlow';
import { ScheduleForm } from './ScheduleForm';
import { ScheduleList } from './ScheduleList';
import { SchedulePage } from './SchedulePage';

export default function SchedulesView(props: ViewProps) {
  const { a, b, query } = props;
  if (!a) return <ScheduleList />;
  if (a === 'new' && !b) return query.get('mode') === 'schedule' ? <ScheduleForm /> : <NewPlan />;
  if (a === 'plan' && b) return <PlanPage key={b} plan={b} />;
  if (b === 'edit') return <ScheduleForm key={a} name={a} />;
  return <SchedulePage key={a} name={a} />;
}
