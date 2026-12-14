/*
 * Restores and the restore wizard. Pending: replace this file; keep the
 * default export and ViewProps (a: restore name or "new"; query
 * ?backup=<name> preselects the backup).
 */

import React from 'react';
import { ViewProps } from '../../shell/nav';
import { Mono } from '../../ui/kit';
import { Placeholder } from '../../ui/Placeholder';

export default function RestoresView(props: ViewProps) {
  const backup = props.query.get('backup');
  if (props.a === 'new')
    return (
      <Placeholder
        title="Restore"
        intro="Choose what to bring back from a backup, and where."
        items={[
          'The mapping: source namespaces on the left, targets on the right, conflicts and renamed namespaces marked',
          'What to restore (namespaces, resources, labels), how volumes come back, what to do with objects that exist',
          'The full form of every Restore field, its YAML, a dry run, then the restore with live progress',
        ]}
      >
        {backup && (
          <p>
            Restoring from backup <Mono>{backup}</Mono>.
          </p>
        )}
      </Placeholder>
    );
  return (
    <Placeholder
      title={props.a ? `Restore ${props.a}` : 'Restores'}
      intro="A restore brings back what a backup holds, into the same namespaces or new ones."
      items={['Every restore with its result, progress, warnings and errors, logs and volumes', 'Start a restore from any backup']}
    />
  );
}
