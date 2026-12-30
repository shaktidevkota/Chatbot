const DATABASE_NAME = 'nepal-legal-intelligence';
const DATABASE_VERSION = 1;
const STORE_NAMES = ['conversations', 'documents', 'cases', 'research'];
let databasePromise;

function openDatabase() {
  if (!databasePromise) {
    databasePromise = new Promise((resolve, reject) => {
      const request = indexedDB.open(DATABASE_NAME, DATABASE_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        for (const storeName of STORE_NAMES) {
          if (!database.objectStoreNames.contains(storeName)) {
            database.createObjectStore(storeName, { keyPath: 'id' });
          }
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(new Error('Local browser storage could not be opened.'));
      request.onblocked = () => reject(new Error('Close other app tabs to finish updating local storage.'));
    });
  }
  return databasePromise;
}

async function runTransaction(storeName, mode, operation) {
  const database = await openDatabase();
  return new Promise((resolve, reject) => {
    const transaction = database.transaction(storeName, mode);
    const request = operation(transaction.objectStore(storeName));
    let result;
    request.onsuccess = () => { result = request.result; };
    request.onerror = () => reject(new Error('Local browser storage operation failed.'));
    transaction.oncomplete = () => resolve(result);
    transaction.onerror = () => reject(new Error('Local browser storage operation failed.'));
    transaction.onabort = () => reject(new Error('Local browser storage operation was cancelled.'));
  });
}

function storeApi(storeName) {
  return {
    list: () => runTransaction(storeName, 'readonly', (store) => store.getAll()),
    save: (record) => runTransaction(storeName, 'readwrite', (store) => store.put(record)),
    remove: (id) => runTransaction(storeName, 'readwrite', (store) => store.delete(id))
  };
}

export const localStore = {
  conversations: storeApi('conversations'),
  documents: storeApi('documents'),
  cases: storeApi('cases'),
  research: storeApi('research')
};
