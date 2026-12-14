import {
  createContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { basicShapes, type ShapeLibrary } from '../../board/rendering/shapes';
import type { HostMessage } from '../../board/protocol/messages';

export const ShapeContext = createContext<ShapeLibrary>({
  shapes: [],
  toolbar: [...basicShapes],
});
export function ShapeLibraryProvider({ children }: { children: ReactNode }) {
  const [library, setLibrary] = useState<ShapeLibrary>({
    shapes: [],
    toolbar: [...basicShapes],
  });
  const revision = useRef(-1);
  useEffect(() => {
    const receive = (event: MessageEvent<HostMessage>) => {
      if (
        event.data.type === 'state' &&
        event.data.revision >= revision.current
      ) {
        revision.current = event.data.revision;
        setLibrary(
          event.data.shapeLibrary ?? { shapes: [], toolbar: [...basicShapes] },
        );
      }
    };
    window.addEventListener('message', receive);
    return () => window.removeEventListener('message', receive);
  }, []);
  return (
    <ShapeContext.Provider value={library}>{children}</ShapeContext.Provider>
  );
}
