// Web build (development only): there is no file system, and the picker's blob: URLs
// die on reload, so a waiting photo is kept in the database as a data: URL instead.
export async function keepPhoto(pickedUri: string): Promise<string> {
  const blob = await (await fetch(pickedUri)).blob();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

export const photoFileExists = (_uri: string) => true;
export function deletePhotoFiles(_uris: string[]) {}
export function deleteAllPhotoFiles() {}
