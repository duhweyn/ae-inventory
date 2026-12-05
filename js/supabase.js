/* Connection to Supabase (loaded before app.js).
   The publishable key is meant to be public: the access rules in the database decide what each user can see and change. */
const SUPABASE_URL = 'https://tywsegtprzzdonendvfu.supabase.co';
const SUPABASE_KEY = 'sb_publishable_9gcxLDXiBw9GmElPj4XXRA_oq0CYLFI';

// The address the page was opened with. app.js redirects to the login screen as soon as it loads,
// so auth.js reads this to return to the screen the user was on, or to show an error from an email link.
const START_HASH = location.hash;

// "Remember me": checked = stay signed in after the browser is closed (localStorage),
// unchecked = signed in for this tab only (sessionStorage).
const REMEMBER_KEY = 'ae-remember';
const remembering = () => { try { return localStorage.getItem(REMEMBER_KEY) !== '0'; } catch { return false; } };
const authStorage = {
  getItem(key) {
    try { return localStorage.getItem(key) ?? sessionStorage.getItem(key); } catch { return null; }
  },
  setItem(key, value) {
    try {
      const [keep, drop] = remembering() ? [localStorage, sessionStorage] : [sessionStorage, localStorage];
      keep.setItem(key, value);
      drop.removeItem(key);
    } catch { /* storage blocked: the session lasts until the page is closed */ }
  },
  removeItem(key) {
    try { localStorage.removeItem(key); sessionStorage.removeItem(key); } catch { }
  }
};

// sb is null when the Supabase library did not load (no internet); auth.js then shows a message.
const sb = window.supabase
  ? window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
      auth: {
        flowType: 'pkce',          // email links come back as ?code=... so they don't clash with the #/screen addresses
        detectSessionInUrl: true,
        persistSession: true,
        autoRefreshToken: true,
        storage: authStorage
      }
    })
  : null;
