/*
 * Backups: the list (/backup/backups), a backup's page
 * (/backup/backups/<name>[/<tab>]) and Back up now (/backup/backups/new).
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { BackupList } from './BackupList';
import { BackupPage } from './BackupPage';
import { NewBackup } from './NewBackup';

export default function BackupsView(props: ViewProps) {
  if (!props.a) return <BackupList {...props} />;
  if (props.a === 'new' && !props.b) return <NewBackup {...props} />;
  return <BackupPage key={props.a} name={props.a} tab={props.b} />;
}
