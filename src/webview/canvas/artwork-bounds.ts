// A fixed-size node can have visible text above and below its frame.
export function artworkBounds(element: Element) {
  const box = element.getBoundingClientRect();
  if (!element.matches('.react-flow__node, .object')) return box;
  for (const child of element.querySelectorAll(
    '.object-content > :not([hidden])',
  )) {
    const rect = child.getBoundingClientRect();
    if (!rect.width && !rect.height) continue;
    const right = Math.max(box.right, rect.right),
      bottom = Math.max(box.bottom, rect.bottom);
    box.x = Math.min(box.x, rect.left);
    box.y = Math.min(box.y, rect.top);
    box.width = right - box.x;
    box.height = bottom - box.y;
  }
  return box;
}
