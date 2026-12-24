// Where the sign-in token is kept: the browser's storage, so it outlasts a
// reload. Where storage is blocked (some private windows and strict settings)
// it is kept in memory instead, and the session lasts until the page reloads.
// `storage` is a function because even naming localStorage can throw.
export function createTokenStore(storage, key = 'hh-token') {
  // Only while storage refuses the token: otherwise signing out in one tab
  // would leave another holding on to its own copy
  let inMemory = null;
  return {
    get() {
      try {
        return storage().getItem(key) ?? inMemory;
      } catch {
        return inMemory;
      }
    },
    set(token) {
      inMemory = null;
      try {
        if (token) storage().setItem(key, token);
        else storage().removeItem(key);
      } catch {
        inMemory = token || null;
      }
    },
  };
}
