import { beforeEach, describe, expect, it, vi } from 'vitest';

const ios = vi.hoisted(() => ({ writeFile: vi.fn(), share: vi.fn() }));
vi.mock('@capacitor/filesystem', () => ({
  Filesystem: { writeFile: ios.writeFile },
  Directory: { Cache: 'CACHE' },
  Encoding: { UTF8: 'utf8' },
}));
vi.mock('@capacitor/share', () => ({ Share: { share: ios.share } }));
vi.mock('../../src/native/aksmashBridge', () => ({ isNativeIos: () => true }));

import { exportTextFile } from '../../src/native/exportFile';

describe('exportTextFile on iOS', () => {
  beforeEach(() => {
    ios.writeFile.mockReset().mockResolvedValue({ uri: 'file:///cache/s.csv' });
    ios.share.mockReset().mockResolvedValue({});
  });

  it('writes the file and opens the share sheet for it', async () => {
    expect(await exportTextFile('s.csv', 'a,b', 'text/csv')).toBe(true);
    expect(ios.writeFile).toHaveBeenCalledWith({ path: 's.csv', data: 'a,b', directory: 'CACHE', encoding: 'utf8' });
    expect(ios.share).toHaveBeenCalledWith({ files: ['file:///cache/s.csv'] });
  });

  it('reports a cancelled share as not exported', async () => {
    ios.share.mockRejectedValue(new Error('Share canceled'));
    expect(await exportTextFile('s.csv', 'a,b', 'text/csv')).toBe(false);
  });

  it('passes real failures on', async () => {
    ios.writeFile.mockRejectedValue(new Error('disk full'));
    await expect(exportTextFile('s.csv', 'a,b', 'text/csv')).rejects.toThrow('disk full');
  });
});
