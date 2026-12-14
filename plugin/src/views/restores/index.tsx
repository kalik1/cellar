/*
 * Restores:
 *
 *   /backup/restores                              every restore
 *   /backup/restores/new?backup=<name>            the restore wizard (?schedule=<name>: its newest backup)
 *   /backup/restores/modifiers[/<configmap>|new]  resource modifiers, the storage class and image mappings
 *   /backup/restores/<name>[/<tab>]               a restore ("new" and "modifiers" carry their tab)
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { ModifiersView } from './Modifiers';
import { RestoreList } from './RestoreList';
import { RestorePage } from './RestorePage';
import { RestoreWizard } from './RestoreWizard';

export default function RestoresView(props: ViewProps) {
  const { a, b } = props;
  if (!a) return <RestoreList />;
  if (a === 'new' && !b) return <RestoreWizard {...props} />;
  if (a === 'modifiers' && (!b || !['problems', 'objects', 'volumes', 'operations', 'logs', 'yaml'].includes(b))) return <ModifiersView {...props} />;
  return <RestorePage key={a} name={a} tab={b} />;
}
