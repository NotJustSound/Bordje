import { useLayoutEffect, useRef } from 'react';
import { useInternalNode, useStore } from '@xyflow/react';

export function useFittedComment(id: string, open: boolean, text: string) {
  const input = useRef<HTMLTextAreaElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  const node = useInternalNode(id);
  const transform = useStore((state) => (open ? state.transform : undefined));

  useLayoutEffect(() => {
    const textarea = input.current;
    const editor = panel.current;
    const anchor = button.current;
    if (!open || !textarea || !editor || !anchor) return;
    const fit = () => {
      editor.style.width = '';
      const fitHeight = () => {
        textarea.style.height = '0px';
        const border = textarea.offsetHeight - textarea.clientHeight;
        textarea.style.height = `${textarea.scrollHeight + border}px`;
      };
      fitHeight();
      // Use more of the window's width before allowing a long comment to
      // extend beyond its height. Text keeps the same font size at every zoom.
      const maxWidth = window.innerWidth - 32;
      while (
        editor.offsetHeight > window.innerHeight - 32 &&
        editor.offsetWidth < maxWidth
      ) {
        editor.style.width = `${Math.min(maxWidth, editor.offsetWidth * 1.5)}px`;
        fitHeight();
      }
      const bounds = anchor.getBoundingClientRect();
      const x = Math.max(
        16,
        Math.min(
          bounds.right - editor.offsetWidth,
          window.innerWidth - 16 - editor.offsetWidth,
        ),
      );
      let top = bounds.top - 12 - editor.offsetHeight;
      if (
        top < 16 &&
        bounds.bottom + 12 + editor.offsetHeight <= window.innerHeight - 16
      )
        top = bounds.bottom + 12;
      const y = Math.max(
        16,
        Math.min(top, window.innerHeight - 16 - editor.offsetHeight),
      );
      editor.style.left = `${x}px`;
      editor.style.top = `${y}px`;
    };
    fit();
    let width = textarea.clientWidth;
    const observer = new ResizeObserver(() => {
      if (textarea.clientWidth === width) return;
      fit();
      width = textarea.clientWidth;
    });
    observer.observe(textarea);
    window.addEventListener('resize', fit);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fit);
    };
  }, [open, text, transform, node]);

  return { input, panel, button };
}
