export const TOKEN_KEY = 'hh-token';

// Where the sign-in token is kept: the browser's storage, so it outlasts a
// reload. Where storage is blocked (some private windows and strict settings)
// it is kept in memory instead, and the session lasts until the page reloads.
// `storage` is a function because even naming localStorage can throw.
export function createTokenStore(storage, key = TOKEN_KEY) {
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

// Whose session a token is: the account id it carries, or null. Only to tell
// two accounts apart; whether the token is good is for the server to say.
export function accountOf(token) {
  try {
    const payload = token.split('.')[1].replaceAll('-', '+').replaceAll('_', '/');
    return JSON.parse(atob(payload)).sub ?? null;
  } catch {
    return null;
  }
}

// Whether another account has signed in since a request was sent with `sent`
export const takenOver = (sent, stored) => Boolean(sent && stored) && accountOf(sent) !== accountOf(stored);
