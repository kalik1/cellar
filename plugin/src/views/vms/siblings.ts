/*
 * The route the sibling virtualization console registers for its pages
 * (one route, /<console>/:view?/:a?/:b?/:c?; a VM is view "vm", a the
 * namespace, b the name). Cellar links there only when Headlamp knows the
 * route (headlampUrl returns null otherwise). Named here, once, on
 * purpose: the hygiene test allows this file the sibling's name.
 */

import { headlampUrl } from '../../shell/nav';

export const SIBLING_VM_ROUTE = 'hangar';

/** The virtualization console's page of a VM, when that console registers its route. */
export function siblingVmUrl(ns: string, name: string): string | null {
  return headlampUrl(SIBLING_VM_ROUTE, { view: 'vm', a: ns, b: name });
}
