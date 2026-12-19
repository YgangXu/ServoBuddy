const dbName = "servobuddy-elf";

interface StoredElf {
  name: string;
  data: ArrayBuffer;
  handle?: FileSystemFileHandle;
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(dbName, 1);
    request.onupgradeneeded = () => request.result.createObjectStore("files");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveElf(name: string, data: ArrayBuffer, handle?: FileSystemFileHandle) {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction("files", "readwrite");
    tx.objectStore("files").put({name, data, handle} satisfies StoredElf, name);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function loadElf(name: string): Promise<StoredElf | null> {
  const db = await openDb();
  const stored = await new Promise<StoredElf | undefined>((resolve, reject) => {
    const tx = db.transaction("files", "readonly");
    const request = tx.objectStore("files").get(name);
    request.onsuccess = () => resolve(request.result as StoredElf | undefined);
    request.onerror = () => reject(request.error);
  });
  db.close();
  return stored ?? null;
}
