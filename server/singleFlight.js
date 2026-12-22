// Share pending work only. Both successes and failures release the key so
// the next refresh sees writes made since the previous request.
export function singleFlight(load) {
  const pending = new Map();
  return (key) => {
    if (!pending.has(key)) {
      const request = Promise.resolve().then(() => load(key)).finally(() => pending.delete(key));
      pending.set(key, request);
    }
    return pending.get(key);
  };
}
