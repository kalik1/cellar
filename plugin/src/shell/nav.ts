/*
 * Cellar is one Headlamp route, /backup/:view?/:a?/:b?/:c?, so the shell
 * (lists, tasks) stays mounted while you move. The URLs other plugins and
 * the next screens link to:
 *
 *   /c/<cluster>/backup                              overview
 *   /c/<cluster>/backup/backups                      backups
 *   /c/<cluster>/backup/backups/<name>[/<tab>]       a backup (tab: contents, volumes, hooks,
 *                                                    operations, logs, problems, yaml)
 *   /c/<cluster>/backup/backups/new[?namespace=…]    back up now (simple flow, then the full form)
 *   /c/<cluster>/backup/restores/new?backup=<name>   restore wizard
 *   /c/<cluster>/backup/<view>[/<a>/<b>/<c>]         schedules, restores, locations, volumes, vms,
 *                                                    movement, repositories, server, activity
 *
 * "new" as the first segment of a view means "create": an object named
 * "new" is reached with its tab (backupHref adds it).
 */

import { Router } from '@kinvolk/headlamp-plugin/lib';
import { useHistory, useLocation, useParams } from 'react-router-dom';

export const ROUTE_NAME = 'cellar';
export const ROUTE_PATH = '/backup/:view?/:a?/:b?/:c?';

export type View = 'overview' | 'backups' | 'schedules' | 'restores' | 'locations' | 'volumes' | 'vms' | 'movement' | 'repositories' | 'server' | 'activity';

export const VIEWS: View[] = ['overview', 'backups', 'schedules', 'restores', 'locations', 'volumes', 'vms', 'movement', 'repositories', 'server', 'activity'];

/** What every view gets from the route: the path segments after it, and the query string. */
export interface ViewProps {
  a?: string;
  b?: string;
  c?: string;
  query: URLSearchParams;
}

export type Query = Record<string, string | undefined>;

export function hrefFor(view: View, a?: string, b?: string, c?: string, query?: Query): string {
  const params: Record<string, string> = {};
  if (view !== 'overview' || a) params.view = view;
  if (a) params.a = a;
  if (a && b) params.b = b;
  if (a && b && c) params.c = c;
  let url: string;
  try {
    url = Router.createRouteURL(ROUTE_NAME, params);
  } catch {
    url = `/backup${['view', 'a', 'b', 'c']
      .filter(k => params[k])
      .map(k => `/${encodeURIComponent(params[k])}`)
      .join('')}`;
  }
  const q = Object.entries(query ?? {}).filter(([, v]) => v !== undefined && v !== '') as [string, string][];
  return q.length ? `${url}?${new URLSearchParams(q).toString()}` : url;
}

export interface Nav extends ViewProps {
  view: View;
  href: typeof hrefFor;
  go: (view: View, a?: string, b?: string, c?: string, query?: Query) => void;
}

function safeDecode(s?: string): string | undefined {
  if (s === undefined) return undefined;
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

export function useNav(): Nav {
  const p = useParams<{ view?: string; a?: string; b?: string; c?: string }>();
  const loc = useLocation();
  const history = useHistory();
  const view = (VIEWS.includes(p.view as View) ? p.view : 'overview') as View;
  return {
    view,
    a: safeDecode(p.a),
    b: safeDecode(p.b),
    c: safeDecode(p.c),
    query: new URLSearchParams(loc.search),
    href: hrefFor,
    go: (v, a, b, c, q) => history.push(hrefFor(v, a, b, c, q)),
  };
}

/** A backup's page (and tab). A backup named "new" always carries its tab, so it is not the create flow. */
export function backupHref(name: string, tab?: string): string {
  return hrefFor('backups', name, tab ?? (name === 'new' ? 'summary' : undefined));
}

/** The create flow ("Back up now"), optionally prefilled. */
export function newBackupHref(query?: Query): string {
  return hrefFor('backups', 'new', undefined, undefined, query);
}

/** The restore wizard (Restores view), from a backup. */
/** The restore wizard for a backup; with `namespace`, that namespace chosen. */
export function restoreFromHref(backup: string, namespace?: string): string {
  return hrefFor('restores', 'new', undefined, undefined, namespace ? { backup, namespace } : { backup });
}

export const scheduleHref = (name: string) => hrefFor('schedules', name);
export const locationHref = (name: string) => hrefFor('locations', name);

/** A Headlamp route's URL, or null when no plugin or page registers it. */
export function headlampUrl(route: string, params: Record<string, string>): string | null {
  try {
    return Router.createRouteURL(route, params);
  } catch {
    return null;
  }
}

/** A page of the k4all addon's settings (/k4all/settings/<page>) when the k4all plugin is loaded. */
export function k4allAddonUrl(page = 'backup'): string | null {
  const base = headlampUrl('k4all-settings', {});
  return base && base !== '/' ? `${base.replace(/\/$/, '')}/${page}` : null;
}
