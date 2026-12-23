/* Sign in, sign up, password reset and sign out with Supabase Auth (loaded last, after app.js and units.js).
   - Log in: email and password. The user's name, role and business come from the profiles table.
   - Create account: owner sign-up. Supabase emails a confirmation link; the business is created on the first sign-in.
     Staff accounts are added by the owner (coming in a later step).
   - Forgot password: Supabase emails a reset link that opens the "Set a new password" screen.
   - The session is kept between visits when "Remember me" is checked, so a reload stays signed in.
   It uses the globals from app.js (routes, actions, submits, screen, go, user, ...) and sb from supabase.js. */
(() => {
  if (typeof routes === 'undefined' || typeof actions === 'undefined' || typeof submits === 'undefined' || typeof render !== 'function') {
    console.error('auth.js must be loaded after js/app.js.');
    return;
  }

  const MIN_PASSWORD = 8;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PUBLIC = ['register', 'forgot', 'reset'];   // screens that open without being signed in
  const BASE = location.origin + location.pathname;  // where email links send people back to
  const OFFLINE = 'Could not reach the server. Check your internet connection and reload the page.';
  let notice = null;                                  // { text, email, bad } shown once on the next login screen
  let forgot = { step: 'ask', email: '' };            // ask -> sent
  let booting = true;                                 // true while a saved session is being restored at start-up
  let recovering = false;                             // true after a password reset link was opened

  /* ---------- styles (kept here so only one file has to be added) ---------- */
  const style = document.createElement('style');
  style.id = 'auth-styles';
  style.textContent = `
    @keyframes auth-fade{from{opacity:0}to{opacity:1}}
    .auth{justify-content:flex-start}
    .auth-box{margin:auto;width:100%;max-width:420px}
    .auth.fresh .auth-box{animation:auth-fade .25s ease-out}
    .auth .brand{margin-bottom:24px}
    .auth .logo{width:48px;height:48px;margin-bottom:10px}
    .auth .brand h2{font-size:20px;line-height:24px;margin-bottom:6px}
    .auth-title{text-align:center;margin-bottom:34px}
    .auth-title h3{font-size:20px;line-height:24px;font-weight:500;margin-bottom:8px}
    .auth-title p{font-size:14px;line-height:18px;color:var(--gray)}
    .auth .line-input{margin-bottom:34px}
    .auth .line-input.invalid{border-bottom-color:var(--red)}
    .auth-hint{font-size:12px;line-height:14px;color:var(--gray);margin:-26px 0 26px}
    .auth .primary{margin-top:30px}
    .auth .center+.center{margin-top:10px}
    .auth-icon{width:72px;height:72px;margin:0 auto 20px;border-radius:50%;background:#d27d2d1a;display:grid;place-items:center}
    .auth-note{font-size:12px;line-height:14px;color:var(--gray);text-align:center;margin:-14px 0 0}
    .auth-sent{font-size:14px;color:var(--orange);text-align:center;min-height:19px;margin-top:10px}
    .notice{font-size:14px;line-height:18px;text-align:center;color:var(--orange);margin:-25px 0 25px}
    .notice.bad{color:var(--red)}
    .primary:disabled{opacity:.7;cursor:default}
  `;
  document.head.append(style);

  /* ---------- shared pieces ---------- */
  const input = (id, name, type, label, autocomplete, extra = '', attrs = '') =>
    `<div class="line-input"><input id="${id}" name="${name}" type="${type}" placeholder=" " autocomplete="${autocomplete}" ${attrs}><label for="${id}">${label}</label>${extra}</div>`;
  const eyeButton = `<button type="button" data-act="eye2" aria-label="Show password" style="color:var(--gray)">${ICONS.eye}</button>`;
  const head = (title, text) => `${brand()}<div class="auth-title"><h3>${title}</h3><p>${text}</p></div>`;
  const page = (inner, animate) => { screen.innerHTML = `<div class="splash auth ${animate ? 'fresh' : ''}">${inner}</div>`; };

  // Shows one message under the form and marks the fields that need attention.
  function fail(form, message, ...names) {
    $('.error', form).textContent = message;
    $$('.line-input', form).forEach(box => { box.classList.remove('invalid'); $('input', box).removeAttribute('aria-invalid'); });
    names.forEach(name => {
      const el = form.elements[name];
      if (el) { el.closest('.line-input').classList.add('invalid'); el.setAttribute('aria-invalid', 'true'); }
    });
    const first = names.length && form.elements[names[0]];
    if (first) first.focus();
  }
  const checkPasswords = (form, password, confirm, a = 'password', b = 'confirm') => {
    if (password.length < MIN_PASSWORD) { fail(form, `Password must be at least ${MIN_PASSWORD} characters.`, a); return false; }
    if (password !== confirm) { fail(form, 'Passwords do not match.', b); return false; }
    return true;
  };

  // The main button shows that something is happening while Supabase answers.
  function busy(form, on, text) {
    const button = $('button.primary', form);
    if (!button) return;
    if (on) { button.dataset.label = button.textContent; button.textContent = text; }
    else if (button.dataset.label) button.textContent = button.dataset.label;
    button.disabled = on;
  }

  // Supabase error -> a sentence for the screen.
  function friendly(error) {
    const code = (error && error.code) || '';
    const text = (error && error.message) || String(error);
    if (code === 'invalid_credentials' || /invalid login credentials/i.test(text)) return 'Wrong email or password.';
    if (code === 'email_not_confirmed' || /email not confirmed/i.test(text)) return 'Confirm your email first: open the link we sent you.';
    if (code === 'user_already_exists' || /already registered/i.test(text)) return 'An account with this email already exists. Try logging in.';
    if (code === 'same_password') return 'Choose a password that is different from your old one.';
    if (code === 'session_not_found' || code === 'flow_state_not_found' || /session missing/i.test(text)) return 'This link has expired or was already used. Request a new one.';
    if (code.startsWith('over_') || /rate limit/i.test(text)) return 'Too many attempts. Wait a few minutes and try again.';
    if (/failed to fetch|network|load failed/i.test(text)) return OFFLINE;
    return text;
  }

  /* ---------- the signed-in user ---------- */
  const PROFILE = 'full_name, username, role, active, business_id, businesses(name, staff_can_edit)';

  // Reads the profile. On an owner's first sign-in it creates the business from the sign-up details.
  async function loadProfile(authUser) {
    const read = () => sb.from('profiles').select(PROFILE).eq('id', authUser.id).maybeSingle();
    let { data: profile, error } = await read();
    if (error) throw error;
    if (!profile) {
      const meta = authUser.user_metadata || {};
      if (!meta.business || !meta.full_name) return null;
      const made = await sb.rpc('create_business', { p_business: meta.business, p_full_name: meta.full_name });
      if (made.error) throw made.error;
      ({ data: profile, error } = await read());
      if (error) throw error;
    }
    return profile;
  }

  // Sets the global user that app.js reads (role, first name, business, email).
  async function startSession(authUser) {
    const profile = await loadProfile(authUser);
    if (!profile) { await sb.auth.signOut(); throw new Error('This account is not set up yet. Ask the owner to add you, or create an account.'); }
    if (!profile.active) { await sb.auth.signOut(); throw new Error('This account has been deactivated. Ask the owner of the business.'); }
    const business = profile.businesses || {};
    user = {
      id: authUser.id,
      email: authUser.email,
      role: profile.role,
      first: profile.full_name.split(/\s+/)[0],
      fullName: profile.full_name,
      username: profile.username,
      businessId: profile.business_id,
      business: business.name || '',
      staffCanEdit: business.staff_can_edit !== false
    };
    try { await DB.load(); }   // the business's items, categories and audit trail
    catch (error) { user = null; throw error; }
    DB.live.start(refreshSoon);   // live updates from other phones
  }

  /* ---------- log in ---------- */
  submits.login = async (form, data) => {
    const message = $('.error', form);
    const email = data.email.trim().toLowerCase();
    if (!sb) { message.textContent = OFFLINE; return; }
    if (!email || !data.password) { message.textContent = 'Enter your email and password.'; return; }
    try { localStorage.setItem(REMEMBER_KEY, data.remember ? '1' : '0'); } catch { }
    message.textContent = '';
    busy(form, true, 'LOGGING IN…');
    try {
      const { data: result, error } = await sb.auth.signInWithPassword({ email, password: data.password });
      if (error) throw error;
      await startSession(result.user);
      go('/loading');
    } catch (error) {
      console.error(error);
      message.textContent = friendly(error);
      busy(form, false);
    }
  };

  /* ---------- create account ---------- */
  function registerScreen() {
    page(`<form class="auth-box" data-form="register" novalidate>
      ${head('Create account', 'Set up your business to start tracking stock.')}
      ${input('r-name', 'name', 'text', 'Full name', 'name', '', 'autocapitalize="words"')}
      ${input('r-business', 'business', 'text', 'Business name', 'organization', '', 'autocapitalize="words"')}
      ${input('r-email', 'email', 'text', 'Email', 'email', '', 'inputmode="email" autocapitalize="off" spellcheck="false"')}
      ${input('r-password', 'password', 'password', 'Password', 'new-password', eyeButton)}
      <p class="auth-hint">Use at least ${MIN_PASSWORD} characters.</p>
      ${input('r-confirm', 'confirm', 'password', 'Confirm password', 'new-password')}
      <button class="primary">CREATE ACCOUNT</button>
      <div class="center"><button type="button" class="link" data-act="go-login">Already have an account? Log in</button></div>
      <p class="error center" role="alert"></p>
    </form>`);
  }

  submits.register = async (form, data) => {
    const name = data.name.trim(), business = data.business.trim(), email = data.email.trim().toLowerCase();
    if (!name) return fail(form, 'Enter your full name.', 'name');
    if (!business) return fail(form, 'Enter your business name.', 'business');
    if (!email) return fail(form, 'Enter your email.', 'email');
    if (!EMAIL.test(email)) return fail(form, 'Enter a valid email address.', 'email');
    if (!checkPasswords(form, data.password, data.confirm)) return;
    if (!sb) return fail(form, OFFLINE);
    try { localStorage.setItem(REMEMBER_KEY, '1'); } catch { }   // the confirmation link must find this browser's sign-in data
    busy(form, true, 'CREATING ACCOUNT…');
    try {
      const { data: result, error } = await sb.auth.signUp({
        email,
        password: data.password,
        options: { data: { full_name: name, business }, emailRedirectTo: BASE + '?confirmed=1' }
      });
      if (error) throw error;
      // Email confirmation turned off in Supabase: signed in at once.
      if (result.session) { await startSession(result.user); go('/loading'); return; }
      // Supabase answers an existing, confirmed email with a user that has no identities.
      if (result.user && Array.isArray(result.user.identities) && result.user.identities.length === 0) {
        busy(form, false);
        return fail(form, 'An account with this email already exists. Try logging in.', 'email');
      }
      notice = { text: 'Account created. Open the link we emailed you to confirm it, then log in.', email };
      go('/login');
    } catch (error) {
      console.error(error);
      busy(form, false);
      fail(form, friendly(error));
    }
  };

  /* ---------- forgot password ---------- */
  function drawForgot(animate) {
    if (forgot.step === 'sent') {
      page(`<div class="auth-box">
        ${brand()}
        <div class="auth-icon" style="color:var(--orange)">${ICONS.mail}</div>
        <div class="auth-title"><h3>Check your email</h3>
          <p>If an account exists for <b>${esc(forgot.email)}</b>, we sent a link to reset your password.</p></div>
        <p class="auth-note">Open the link on this device, in this browser. It works once and expires after a while.</p>
        <button class="primary" data-act="go-login">BACK TO LOG IN</button>
        <div class="center"><button type="button" class="link" data-act="fp-resend">Resend email</button></div>
        <p class="auth-sent" role="status"></p>
      </div>`, animate);
    } else {
      page(`<form class="auth-box" data-form="forgot" novalidate>
        ${head('Forgot password', 'Enter the email you signed up with and we will send you a link to reset your password.')}
        ${input('fp-email', 'email', 'text', 'Email', 'email', '', 'inputmode="email" autocapitalize="off" spellcheck="false"')}
        <button class="primary">SEND RESET LINK</button>
        <div class="center"><button type="button" class="link" data-act="go-login">Back to log in</button></div>
        <p class="error center" role="alert"></p>
      </form>`, animate);
    }
  }

  const sendReset = email => {
    try { localStorage.setItem(REMEMBER_KEY, '1'); } catch { }   // the reset link must find this browser's sign-in data
    return sb.auth.resetPasswordForEmail(email, { redirectTo: BASE + '?reset=1' });
  };

  // The same message is shown whether or not the email has an account, so the screen does not reveal who is registered.
  submits.forgot = async (form, data) => {
    const email = data.email.trim().toLowerCase();
    if (!email) return fail(form, 'Enter your email.', 'email');
    if (!EMAIL.test(email)) return fail(form, 'Enter a valid email address.', 'email');
    if (!sb) return fail(form, OFFLINE);
    busy(form, true, 'SENDING…');
    const { error } = await sendReset(email).catch(e => ({ error: e }));
    if (error) { console.error(error); busy(form, false); return fail(form, friendly(error)); }
    forgot = { step: 'sent', email };
    drawForgot(true);
  };

  /* ---------- set a new password (opened from the email link) ---------- */
  function resetScreen() {
    page(`<form class="auth-box" data-form="reset" novalidate>
      ${head('Set a new password', 'Choose a password you have not used before.')}
      ${input('fp-password', 'password', 'password', 'New password', 'new-password', eyeButton)}
      <p class="auth-hint">Use at least ${MIN_PASSWORD} characters.</p>
      ${input('fp-confirm', 'confirm', 'password', 'Confirm new password', 'new-password')}
      <button class="primary">RESET PASSWORD</button>
      <div class="center"><button type="button" class="link" data-act="go-login">Back to log in</button></div>
      <p class="error center" role="alert"></p>
    </form>`, true);
  }

  submits.reset = async (form, data) => {
    if (!checkPasswords(form, data.password, data.confirm)) return;
    if (!sb) return fail(form, OFFLINE);
    busy(form, true, 'SAVING…');
    try {
      const { data: result, error } = await sb.auth.updateUser({ password: data.password });
      if (error) throw error;
      recovering = false;
      notice = { text: 'Password updated. Log in with your new password.', email: result.user ? result.user.email : '' };
      go('/login');   // the login screen signs out of the reset link's session
    } catch (error) {
      console.error(error);
      busy(form, false);
      fail(form, friendly(error));
    }
  };

  /* ---------- wiring ---------- */
  Object.assign(routes, {
    register: registerScreen,
    forgot: () => { forgot = { step: 'ask', email: '' }; drawForgot(false); },
    reset: () => recovering ? resetScreen() : go('/login')   // only opens from a reset link
  });

  Object.assign(actions, {
    'go-login': () => go('/login'),
    'go-register': () => go('/register'),
    'go-forgot': () => go('/forgot'),
    async 'fp-resend'() {
      const note = $('.auth-sent');
      if (!sb || !note) return;
      note.textContent = 'Sending…';
      const { error } = await sendReset(forgot.email).catch(e => ({ error: e }));
      note.textContent = error ? friendly(error) : 'Another link was sent.';
    },
    eye2(el) {
      const field = $('input', el.closest('.line-input'));
      const show = field.type === 'password';
      field.type = show ? 'text' : 'password';
      el.innerHTML = show ? ICONS.eyeoff : ICONS.eye;
      el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }
  });

  // Login screen: opening it signs out (this is how "Sign Out" in the menu works), connects the
  // "Forgot password" and "Create account" links, and shows the message after a sign-up or reset.
  const drawLogin = routes.login;
  routes.login = function (arg) {
    drawLogin(arg);
    recovering = false;
    DB.reset();   // the next account must not see this one's data
    if (sb && !booting) sb.auth.getSession().then(({ data }) => { if (data.session && !user && !booting) sb.auth.signOut(); }).catch(console.error);
    const remember = $('[data-form=login] [name=remember]');
    if (remember) remember.checked = remembering();
    $$('[data-form=login] button.link').forEach(button => {
      if (/forgot/i.test(button.textContent)) button.dataset.act = 'go-forgot';
      else if (/create/i.test(button.textContent)) button.dataset.act = 'go-register';
    });
    if (!notice) return;
    const email = $('[data-form=login] [name=email]');
    if (email && notice.email) email.value = notice.email;
    const first = $('[data-form=login] .line-input');
    if (first) first.insertAdjacentHTML('beforebegin', `<p class="notice ${notice.bad ? 'bad' : ''}" role="status">${esc(notice.text)}</p>`);
    notice = null;
  };

  // The router sends people who are not signed in back to the login screen. These screens are the exception.
  // While a saved session is checked at start-up, the logo stays on screen instead of a flash of the login form.
  const drawScreen = render;
  render = function () {
    if (booting) { screen.innerHTML = `<div class="splash loading">${brand()}</div>`; return; }
    const open = PUBLIC.includes(location.hash.split('/')[1]) && !user;
    if (open) user = { guest: true };
    try { drawScreen(); } finally { if (open && user && user.guest) user = null; }
  };
  window.removeEventListener('hashchange', drawScreen);
  window.addEventListener('hashchange', render);

  // Typing clears the red message and field mark.
  document.addEventListener('input', e => {
    const form = e.target.closest && e.target.closest('.auth form');
    if (!form) return;
    const message = $('.error', form);
    if (message) message.textContent = '';
    const box = e.target.closest('.line-input');
    if (box) { box.classList.remove('invalid'); e.target.removeAttribute('aria-invalid'); }
  });

  /* ---------- start-up: restore the session, or finish an email link ---------- */
  // Returns the screen to open once start-up is done.
  async function boot() {
    if (!sb) return '/login';   // the login screen explains the problem when someone tries to log in
    const query = new URLSearchParams(location.search);
    const hashError = START_HASH.startsWith('#error') ? new URLSearchParams(START_HASH.slice(1)) : null;
    const linkError = query.get('error_description') || (hashError && hashError.get('error_description'));
    const wanted = START_HASH.startsWith('#/') ? START_HASH.slice(1) : '';
    const wantedName = wanted.split('/')[1];

    let session = null;
    try { ({ data: { session } } = await sb.auth.getSession()); } catch (error) { console.error(error); }
    // Remove ?code=... and the other link details from the address bar.
    if (location.search || hashError) history.replaceState(null, '', location.pathname + (wanted ? '#' + wanted : '#/login'));

    if (linkError) {
      notice = { text: `${linkError.replace(/\+/g, ' ')}. Request a new link.`, bad: true };
      if (session) await sb.auth.signOut();
      return '/login';
    }
    if (query.has('reset')) {
      if (session) { recovering = true; return '/reset'; }
      notice = { text: friendly({ code: 'session_not_found' }), bad: true };
      return '/login';
    }
    if (session) {
      try {
        await startSession(session.user);
        // Go back to the screen that was open before the reload, or start at the stock summary.
        const back = wantedName && routes[wantedName] && !['login', 'loading', ...PUBLIC].includes(wantedName);
        return back ? wanted : '/loading';
      } catch (error) {
        console.error(error);
        notice = { text: friendly(error), email: session.user.email, bad: true };
      }
    } else if (query.has('confirmed')) {
      notice = { text: 'Email confirmed. Log in to continue.' };
    }
    if (PUBLIC.includes(wantedName) && wantedName !== 'reset') return wanted;
    return '/login';
  }

  // Signed out somewhere else (another tab, or the session ended): back to the login screen.
  if (sb) sb.auth.onAuthStateChange((event) => {
    if (event === 'SIGNED_OUT' && user && !user.guest && !booting) { user = null; setTimeout(() => go('/login')); }
  });

  render();   // shows the logo while starting up
  boot()
    .catch(error => { console.error(error); return '/login'; })
    .then(path => { booting = false; go(path); });
})();
