/*
 * The view table: every screen of Cellar (spec §4.2), its tab label, and
 * when it is offered. CellarApp renders the current one; TopBar draws the
 * tabs from it. A new screen replaces its src/views/<area>/index.tsx
 * (default export, ViewProps) and touches nothing here.
 */

import React from 'react';
import { Capabilities } from '../api/velero';
import ActivityView from '../views/activity';
import BackupsView from '../views/backups';
import LocationsView from '../views/locations';
import MovementView from '../views/movement';
import OverviewView from '../views/overview';
import RepositoriesView from '../views/repositories';
import RestoresView from '../views/restores';
import SchedulesView from '../views/schedules';
import ServerView from '../views/server';
import VmsView from '../views/vms';
import VolumesView from '../views/volumes';
import { View, ViewProps } from './nav';

export interface ViewDef {
  view: View;
  label: string;
  component: React.ComponentType<ViewProps>;
  /** Offered only when this holds (virtual machines: KubeVirt is served). */
  when?: (c: Capabilities) => boolean;
}

export const VIEW_TABLE: ViewDef[] = [
  { view: 'overview', label: 'Overview', component: OverviewView },
  { view: 'backups', label: 'Backups', component: BackupsView },
  { view: 'schedules', label: 'Schedules', component: SchedulesView },
  { view: 'restores', label: 'Restores', component: RestoresView },
  { view: 'locations', label: 'Locations', component: LocationsView },
  { view: 'volumes', label: 'Volumes', component: VolumesView },
  { view: 'vms', label: 'Virtual machines', component: VmsView, when: c => c.kubevirt === true },
  { view: 'movement', label: 'Data movement', component: MovementView },
  { view: 'repositories', label: 'Repositories', component: RepositoriesView },
  { view: 'server', label: 'Server', component: ServerView },
  { view: 'activity', label: 'Activity', component: ActivityView },
];

export function viewsFor(c: Capabilities): ViewDef[] {
  return VIEW_TABLE.filter(v => !v.when || v.when(c));
}
