import { describe, expect, it } from 'vitest';
import credits from '../../public/credits.html?raw';
import uiManager from '../ui/UIManager.ts?raw';

const modelFiles = Object.keys(import.meta.glob('../../public/models/**/*.glb', { query: '?url' })).map((path) =>
  path.replace('../../public/models/', '')
);

describe('3D model credits', () => {
  it('credits every shipped model', () => {
    expect(modelFiles.length).toBeGreaterThan(0);
    const missing = modelFiles.filter((file) => !credits.includes(`data-model="${file}"`));
    expect(missing).toEqual([]);
  });

  it('is linked from the interface', () => {
    expect(uiManager).toContain('href="credits.html"');
  });
});
