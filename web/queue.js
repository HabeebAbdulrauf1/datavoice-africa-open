function openQueue() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('datavoice-offline', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('decisions');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function read(database, queueId) {
  return new Promise((resolve, reject) => {
    const request = database.transaction('decisions').objectStore('decisions').get(queueId);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function update(database, queueId, change) {
  return new Promise((resolve, reject) => {
    const transaction = database.transaction('decisions', 'readwrite');
    const store = transaction.objectStore('decisions');
    const lookup = store.get(queueId);
    let failure;
    lookup.onsuccess = () => {
      try {
        store.put(change(lookup.result), queueId);
      } catch (error) {
        failure = error;
        transaction.abort();
      }
    };
    transaction.oncomplete = () => resolve();
    transaction.onabort = () => reject(failure ?? transaction.error);
  });
}

export async function openDecisionQueue(queueId) {
  const database = await openQueue();
  return {
    load: () => read(database, queueId),
    save: entry => update(database, queueId, current => {
      if (current) throw new Error('already_saved');
      return entry;
    }),
    acknowledge: entry => update(database, queueId, current => {
      if (current?.event?.eventId !== entry.event.eventId) throw new Error('queue_changed');
      return entry;
    }),
    close: () => update(database, queueId, current => {
      if (current?.event && !current.receipt) throw new Error('pending');
      // Keep an opaque marker so another tab holding the old context cannot queue an event.
      return { closed: true };
    }),
  };
}
