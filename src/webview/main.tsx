import { ImageAssetsProvider } from './images/image-assets';
import { createRoot } from 'react-dom/client';
import { ReactFlowProvider } from '@xyflow/react';
import { ShapeLibraryProvider } from './shapes/shape-library';
import { ThemeColourProvider } from './controls/theme-colours';
import type { PaletteValues } from '../board/rendering/colours';
import { vscode } from './vscode-api';
import { Canvas } from './canvas/canvas';
import '@xyflow/react/dist/style.css';
import './style.css';

const publishPalette = (colours: PaletteValues) =>
  vscode.postMessage({ type: 'palette', colours });
createRoot(document.getElementById('root')!).render(
  <ReactFlowProvider>
    <ThemeColourProvider publish={publishPalette}>
      <ShapeLibraryProvider>
        <ImageAssetsProvider>
          <Canvas />
        </ImageAssetsProvider>
      </ShapeLibraryProvider>
    </ThemeColourProvider>
  </ReactFlowProvider>,
);
