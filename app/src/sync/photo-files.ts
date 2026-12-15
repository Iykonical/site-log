import { Directory, File, Paths } from "expo-file-system";

// Photos waiting to upload must survive app restarts, so they move from the image
// picker's cache (which the OS may clear) into the app's documents folder.
const photosDir = () => new Directory(Paths.document, "photos");

export async function keepPhoto(pickedUri: string, photoId: string): Promise<string> {
  const dir = photosDir();
  dir.create({ intermediates: true, idempotent: true });
  const dest = new File(dir, `${photoId}.jpg`);
  await new File(pickedUri).move(dest);
  return dest.uri;
}

export function photoFileExists(uri: string): boolean {
  return new File(uri).exists;
}

export function deletePhotoFiles(uris: string[]) {
  for (const uri of uris) {
    try {
      const file = new File(uri);
      if (file.exists) file.delete();
    } catch {
      // Already gone; nothing to clean up.
    }
  }
}

export function deleteAllPhotoFiles() {
  try {
    const dir = photosDir();
    if (dir.exists) dir.delete();
  } catch {}
}
