type EncryptedRecord = { iv: Uint8Array<ArrayBuffer>; data: ArrayBuffer }

let database: Promise<IDBDatabase> | undefined
let key: Promise<CryptoKey> | undefined

function openDatabase() {
  database ??= new Promise((resolve, reject) => {
    try {
      const request = indexedDB.open('sport-pulse-offline', 1)
      request.onupgradeneeded = () => request.result.createObjectStore('records')
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    } catch (error) {
      reject(error)
    }
  })
  return database
}

async function transaction<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase()
  return new Promise((resolve, reject) => {
    const tx = db.transaction('records', mode)
    const request = action(tx.objectStore('records'))
    tx.oncomplete = () => resolve(request.result)
    tx.onabort = () => reject(tx.error ?? request.error)
  })
}

async function loadKey() {
  const existing: CryptoKey | undefined = await transaction('readonly', store => store.get('key'))
  if (existing) return existing
  const created = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  try {
    await transaction('readwrite', store => store.add(created, 'key'))
    return created
  } catch (error) {
    const winner: CryptoKey | undefined = await transaction('readonly', store => store.get('key'))
    if (!winner) throw error
    return winner
  }
}

const encode = new TextEncoder()
const decode = new TextDecoder()

export async function saveOffline(name: string, value: unknown) {
  if (!crypto.subtle) throw new Error("Защищённое хранилище недоступно")
  key ??= loadKey()
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encode.encode(name) }, await key, encode.encode(JSON.stringify(value)),
  )
  await transaction('readwrite', store => store.put({ iv, data }, name))
}

export async function readOffline<T>(name: string): Promise<T | undefined> {
  const record: EncryptedRecord | undefined = await transaction('readonly', store => store.get(name))
  if (!record) return undefined
  key ??= loadKey()
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: record.iv, additionalData: encode.encode(name) }, await key, record.data,
  )
  return JSON.parse(decode.decode(plain)) as T
}

function prefixRange(prefix: string) {
  return IDBKeyRange.bound(prefix, prefix + '\uffff')
}

export async function readOfflineGroup<T>(prefix: string): Promise<T[]> {
  const names = await transaction('readonly', store => store.getAllKeys(prefixRange(prefix)))
  const values = await Promise.all(names.map(name => readOffline<T>(String(name))))
  const found: T[] = []
  for (const value of values) if (value !== undefined) found.push(value)
  return found
}

export async function removeOffline(name: string, group = false) {
  await transaction('readwrite', store => store.delete(group ? prefixRange(name) : name))
}
