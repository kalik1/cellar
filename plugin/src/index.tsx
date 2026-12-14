/*
 * Cellar: a Velero backup console, as a Headlamp plugin.
 * Registrations only; the app lives in src/shell and src/views.
 */

import { registerAppBarAction, registerRoute, registerSidebarEntry } from '@kinvolk/headlamp-plugin/lib';
import React from 'react';
import { registerDetailsSections } from './details';
import { registerIcons } from './icons';
import { AppBadge } from './shell/AppBadge';
import { CellarApp } from './shell/CellarApp';
import { ROUTE_NAME, ROUTE_PATH } from './shell/nav';

registerIcons();

registerSidebarEntry({
  parent: null,
  name: 'cellar',
  label: 'Cellar',
  url: '/backup',
  icon: 'mdi:archive-clock-outline',
});

// One route for the whole app, so lists and tasks survive moving between
// views (src/shell/nav.ts lists the stable URLs).
registerRoute({
  path: ROUTE_PATH,
  exact: false,
  name: ROUTE_NAME,
  sidebar: 'cellar',
  isFullWidth: true,
  component: () => <CellarApp />,
});

registerAppBarAction(<AppBadge />);

registerDetailsSections();
