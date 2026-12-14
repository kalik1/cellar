/*
 * The route the sibling virtualization console registers for its pages
 * (one route, /<console>/:view?/:a?/:b?/:c?; a VM is view "vm", a the
 * namespace, b the name). Cellar links there only when Headlamp knows the
 * route (headlampUrl returns null otherwise). Named here, once, on
 * purpose: the hygiene test allows this file the sibling's name.
 */

export const SIBLING_VM_ROUTE = 'hangar';
