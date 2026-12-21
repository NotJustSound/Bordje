import { equalJson } from '../../board/model';
import {
  createContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { defaultToolbar } from '../../board/rendering/toolbar';
import { type ShapeLibrary } from '../../board/rendering/shapes';
import type { HostMessage } from '../../board/protocol/messages';

export const ShapeContext = createContext<ShapeLibrary>({
  shapes: [],
  toolbar: defaultToolbar(),
});
export function ShapeLibraryProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<ShapeLibrary>({
    shapes: [],
    toolbar: defaultToolbar(),
  });
  const revision = useRef(-1);
  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      if (
        event.data.type === 'state' &&
        event.data.revision >= revision.current
      ) {
        revision.current = event.data.revision;
        const next = event.data.shapeLibrary ?? {
          shapes: [],
          toolbar: defaultToolbar(),
        };
        setLibrary((old) => (equalJson(old, next) ? old : next));
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  return (
    <ShapeContext.Provider value={library}>{children}</ShapeContext.Provider>
  );
}
