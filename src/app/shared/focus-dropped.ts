/**
 * Whether nothing beside this element has the focus. A control that was moved takes the focus back then,
 * and takes it from no other control the author has gone on to.
 */
export function focusDropped(element: Element): boolean {
  const active = (element.getRootNode() as Document | ShadowRoot).activeElement;
  return !active || active.tagName === 'BODY';
}
