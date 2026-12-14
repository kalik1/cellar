/*
 * Storage locations:
 *
 *   /backup/locations                      the routes on the band, every location, snapshot locations
 *   /backup/locations/new                  add storage location (by provider, then every field)
 *   /backup/locations/vsl/<name>|new       a volume snapshot location
 *   /backup/locations/<name>[/route]       a location ("route" for one named new or vsl)
 *   /backup/locations/<name>/edit          edit it
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { AddLocation } from './AddLocation';
import { LocationList } from './LocationList';
import { EditLocation, LocationPage } from './LocationPage';
import { SnapshotLocationEditor } from './SnapshotLocations';

export default function LocationsView({ a, b }: ViewProps) {
  if (!a) return <LocationList />;
  if (a === 'new' && !b) return <AddLocation />;
  if (a === 'vsl' && b && b !== 'route' && b !== 'edit') return <SnapshotLocationEditor key={b} name={b} />;
  if (b === 'edit') return <EditLocation key={a} name={a} />;
  return <LocationPage key={a} name={a} />;
}
