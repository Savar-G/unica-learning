export function createHandleDiagnosticIds(scopeId: string): (handle: object) => string {
  const ids = new WeakMap<object, string>();
  let next = 0;
  return (handle) => {
    let id = ids.get(handle);
    if (id === undefined) {
      id = `${scopeId}#h${++next}`;
      ids.set(handle, id);
    }
    return id;
  };
}
