import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import { isNativeIos } from './aksmashBridge';

/** Saves a text file: share sheet on iOS (its web view ignores downloads), browser download elsewhere. */
export async function exportTextFile(filename: string, content: string, mime: string): Promise<boolean> {
  if (!isNativeIos()) {
    const url = URL.createObjectURL(new Blob([content], { type: mime }));
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    return true;
  }

  const { uri } = await Filesystem.writeFile({
    path: filename,
    data: content,
    directory: Directory.Cache,
    encoding: Encoding.UTF8,
  });
  try {
    await Share.share({ files: [uri] });
    return true;
  } catch (err) {
    if (err instanceof Error && /cancel/i.test(err.message)) return false;
    throw err;
  }
}
