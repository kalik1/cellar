/*
 * The Velero server. Pending: replace this file; keep the default export
 * and ViewProps.
 */

import React from 'react';
import { Placeholder } from '../../ui/Placeholder';

export default function ServerView() {
  return (
    <Placeholder
      title="Server"
      intro="Velero's server: its version, plugins, flags and features, and what k4all manages of it."
      items={['Version and plugins (a ServerStatusRequest)', 'Server flags in words: default volume method, default retention, features', 'The server log']}
    />
  );
}
