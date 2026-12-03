/* Create account and Forgot password screens (loaded after app.js and units.js).
   - Create account: owner sign-up (full name, business name, email, password). Staff are added by the owner under Employees.
   - Forgot password: email -> "check your email" -> (demo link) -> new password -> back to log in.
   - Front end only, like the rest of the prototype: the new account lives in memory (DB.accounts) and no email is sent.
     The password is checked but not stored, because the demo login accepts any password.
   It uses the same globals as units.js (routes, actions, submits, screen, go, ...), so app.js, data.js and styles.css stay unchanged.
   It also hooks the two links on the login screen and lets these two screens open before sign-in. */
(() => {
  if (typeof routes === 'undefined' || typeof actions === 'undefined' || typeof submits === 'undefined' || typeof render !== 'function') {
    console.error('auth.js must be loaded after js/app.js.');
    return;
  }

  const MIN_PASSWORD = 8;
  const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PUBLIC = ['register', 'forgot'];     // screens that open without being signed in
  let notice = null;                         // { text, email } shown once on the next login screen
  let forgot = { step: 'ask', email: '' };   // ask -> sent -> reset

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

  submits.register = (form, data) => {
    const name = data.name.trim(), business = data.business.trim(), email = data.email.trim().toLowerCase();
    if (!name) return fail(form, 'Enter your full name.', 'name');
    if (!business) return fail(form, 'Enter your business name.', 'business');
    if (!email) return fail(form, 'Enter your email.', 'email');
    if (!EMAIL.test(email)) return fail(form, 'Enter a valid email address.', 'email');
    if (!checkPasswords(form, data.password, data.confirm)) return;
    if (DB.accounts[email]) return fail(form, 'An account with this email already exists. Try logging in.', 'email');
    // The first word of the name is what the menu shows, as with the demo accounts.
    DB.accounts[email] = { role: 'owner', first: name.split(/\s+/)[0], business, email };
    notice = { text: 'Account created. Log in to continue.', email };
    go('/login');
  };

  /* ---------- forgot password ---------- */
  function drawForgot(animate) {
    if (forgot.step === 'sent') {
      page(`<div class="auth-box">
        ${brand()}
        <div class="auth-icon" style="color:var(--orange)">${ICONS.mail}</div>
        <div class="auth-title"><h3>Check your email</h3>
          <p>If an account exists for <b>${esc(forgot.email)}</b>, we sent a link to reset your password.</p></div>
        <p class="auth-note">Prototype only: no email is actually sent.</p>
        <button class="primary" data-act="go-login">BACK TO LOG IN</button>
        <div class="center"><button type="button" class="link" data-act="fp-open-link">Open reset link (demo)</button></div>
        <div class="center"><button type="button" class="link" data-act="fp-resend">Resend email</button></div>
        <p class="auth-sent" role="status"></p>
      </div>`, animate);
    } else if (forgot.step === 'reset') {
      page(`<form class="auth-box" data-form="reset" novalidate>
        ${head('Set a new password', 'Choose a password you have not used before.')}
        ${input('fp-password', 'password', 'password', 'New password', 'new-password', eyeButton)}
        <p class="auth-hint">Use at least ${MIN_PASSWORD} characters.</p>
        ${input('fp-confirm', 'confirm', 'password', 'Confirm new password', 'new-password')}
        <button class="primary">RESET PASSWORD</button>
        <div class="center"><button type="button" class="link" data-act="go-login">Back to log in</button></div>
        <p class="error center" role="alert"></p>
      </form>`, animate);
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

  // The same message is shown whether or not the email has an account, so the screen does not reveal who is registered.
  submits.forgot = (form, data) => {
    const email = data.email.trim().toLowerCase();
    if (!email) return fail(form, 'Enter your email.', 'email');
    if (!EMAIL.test(email)) return fail(form, 'Enter a valid email address.', 'email');
    forgot = { step: 'sent', email };
    drawForgot(true);
  };
  submits.reset = (form, data) => {
    if (!checkPasswords(form, data.password, data.confirm)) return;
    notice = { text: 'Password updated. Log in with your new password.', email: forgot.email };
    go('/login');
  };

  /* ---------- wiring ---------- */
  Object.assign(routes, {
    register: registerScreen,
    forgot: () => { forgot = { step: 'ask', email: '' }; drawForgot(false); }
  });

  Object.assign(actions, {
    'go-login': () => go('/login'),
    'go-register': () => go('/register'),
    'go-forgot': () => go('/forgot'),
    'fp-open-link': () => { forgot.step = 'reset'; drawForgot(true); },
    'fp-resend': () => { const note = $('.auth-sent'); if (note) note.textContent = 'Another link was sent.'; },
    eye2(el) {
      const field = $('input', el.closest('.line-input'));
      const show = field.type === 'password';
      field.type = show ? 'text' : 'password';
      el.innerHTML = show ? ICONS.eyeoff : ICONS.eye;
      el.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
    }
  });

  // Login screen: connect "Forgot password" and "Create account", and show the message after a sign-up or reset.
  const drawLogin = routes.login;
  routes.login = function (arg) {
    drawLogin(arg);
    $$('[data-form=login] button.link').forEach(button => {
      if (/forgot/i.test(button.textContent)) button.dataset.act = 'go-forgot';
      else if (/create/i.test(button.textContent)) button.dataset.act = 'go-register';
    });
    if (!notice) return;
    const email = $('[data-form=login] [name=email]');
    if (email) email.value = notice.email;
    const first = $('[data-form=login] .line-input');
    if (first) first.insertAdjacentHTML('beforebegin', `<p class="notice" role="status">${esc(notice.text)}</p>`);
    notice = null;
  };

  // The router sends people who are not signed in back to the login screen. These two screens are the exception.
  const drawScreen = render;
  render = function () {
    const open = PUBLIC.includes(location.hash.split('/')[1]) && !user;
    if (open) user = { guest: true };
    try { drawScreen(); } finally { if (open) user = null; }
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
})();
