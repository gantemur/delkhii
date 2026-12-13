// A key identifies reusable content. Only a live ticket may write to the UI.
export function requests() {
  let generation = 0, serial = 0, pending;
  function reset() {
    generation++;
    serial = 0;
    pending = null;
  }
  function begin(key) {
    pending = { generation, ticket:++serial, key };
    return pending;
  }
  function accept(reply) {
    if (!pending || reply?.generation !== generation || reply.ticket !== pending.ticket ||
        reply.key !== pending.key) return false;
    pending = null;
    return true;
  }
  return { reset, begin, accept, cancel() { pending = null; } };
}
