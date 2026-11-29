import { h, toast, withBusy } from './ui.js';
import { api, session, guest, ApiError } from './api.js';
import { newRef } from './model.js';

// carried between the steps (verify, reset). keepGuest: move the resumes made as a guest into the account after login.
const pending = { email: '', notice: '', keepGuest: true };

/** After a successful login or email check: start the session and, if the person wants, bring their guest resumes along. */
async function startSession(r, nav) {
  const bring = guest.enabled && guest.count > 0 && pending.keepGuest ? guest.snapshot() : [];
  session.set(r.token, r.user);
  let moved = 0;
  for (const g of bring) {
    try { await api.createResume({ name: g.name, data: g.data, clientRef: newRef(), clientUpdatedAt: g.clientUpdatedAt || Date.now() }); moved += 1; } catch { /* keep going: the rest still move */ }
  }
  const lost = guest.enabled && guest.count > 0 && !pending.keepGuest ? guest.count : 0;
  guest.exit(); // guest resumes are either in the account now, or were left behind on purpose
  pending.email = ''; pending.keepGuest = true;
  if (bring.length) toast(moved === bring.length ? `${moved} guest resume${moved === 1 ? '' : 's'} added to your account.` : `${moved} of ${bring.length} guest resumes were added. Check your list.`, moved === bring.length ? undefined : 'error');
  else if (lost) toast('Guest resumes were removed.');
  nav('#/resumes');
}

/** "Keep my guest resumes" tick box, shown on log in / sign up only when there is something to keep. */
function keepGuestBox() {
  if (!guest.enabled || guest.count === 0) return null;
  const box = h('input', { type: 'checkbox', checked: pending.keepGuest, onchange: () => { pending.keepGuest = box.checked; } });
  return h('label', { class: 'check guest-keep' }, box, h('span', {}, `Add my ${guest.count} guest resume${guest.count === 1 ? '' : 's'} to my account`));
}

function passwordInput(id, autocomplete) {
  const input = h('input', { id, type: 'password', required: true, autocomplete, minlength: 8, maxlength: 72 });
  const toggle = h('button', { type: 'button', class: 'link small', onclick: () => {
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    toggle.textContent = show ? 'Hide' : 'Show';
  } }, 'Show');
  return { input, row: h('div', { class: 'pw-row' }, input, toggle) };
}

function card(title, subtitle, form, footer) {
  return h('main', { class: 'auth' },
    h('div', { class: 'brand big' }, 'AutoResume'),
    h('div', { class: 'card auth-card' }, h('h1', {}, title), subtitle ? h('p', { class: 'muted' }, subtitle) : null, form, footer ? h('div', { class: 'auth-foot' }, footer) : null));
}

const link = (text, href) => h('a', { href, class: 'link' }, text);
const errorBox = () => h('div', { class: 'error', role: 'alert', hidden: true });
function showError(box, msg) { box.textContent = msg; box.hidden = !msg; }
const errText = (e) => (e instanceof ApiError ? e.message : 'Something went wrong. Please try again.');

function field(label, input) { return h('label', { class: 'field' }, h('span', {}, label), input); }

/** "Continue without an account": a link on the log in and sign up pages. */
function guestLink(nav) {
  if (guest.enabled) return h('a', { href: '#/resumes', class: 'link' }, 'Back to my guest resumes');
  return h('button', { type: 'button', class: 'link', onclick: () => { guest.enter(); nav('#/resumes'); } }, 'Or continue without an account');
}

const point = (ok, text) => h('li', { class: ok ? 'yes' : 'no' }, h('span', { class: 'mark', 'aria-hidden': 'true' }, ok ? '✓' : '–'), h('span', {}, text));

/** First screen for a new visitor: use it with an account, or without one. Says plainly what each choice means. */
export function startView(nav) {
  const withAccount = h('section', { class: 'card choice' },
    h('h2', {}, 'With an account'),
    h('p', { class: 'muted' }, 'Best if you want to keep your resumes.'),
    h('ul', { class: 'points' },
      point(true, 'Resumes are saved online and sync between the web and the phone app'),
      point(true, 'Open them again any time, on any device'),
      point(true, 'All features, including AI help and your daily AI allowance'),
      point(false, 'Needs your email (we send a 6-digit code once)')),
    h('div', { class: 'actions' }, h('a', { class: 'btn primary block', href: '#/register' }, 'Create an account'), h('a', { class: 'btn block', href: '#/login' }, 'Log in')));
  const without = h('section', { class: 'card choice' },
    h('h2', {}, 'Without an account'),
    h('p', { class: 'muted' }, 'Best for a quick try or a one-time resume.'),
    h('ul', { class: 'points' },
      point(true, 'Every feature works: templates, ATS check, cover letter, PDF and Word, AI help'),
      point(true, 'No email, no password'),
      point(false, 'Nothing is saved online. Your resumes are erased when you close this tab'),
      point(false, 'No sync with the phone, and a smaller daily AI allowance'),
      point(false, 'Download your PDF before you leave')),
    h('div', { class: 'actions' }, h('button', { type: 'button', class: 'btn block', onclick: () => { guest.enter(); nav('#/resumes'); } }, guest.enabled ? 'Back to my guest resumes' : 'Continue without an account')));
  return h('main', { class: 'auth start' },
    h('div', { class: 'brand big' }, 'AutoResume'),
    h('h1', { class: 'start-title' }, 'How do you want to use it?'),
    h('p', { class: 'muted start-sub' }, 'You can change your mind later. Creating an account from guest mode lets you bring your resumes with you.'),
    h('div', { class: 'choices' }, withAccount, without));
}

export function loginView(nav) {
  const err = errorBox();
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', maxlength: 254, value: pending.email });
  const pw = passwordInput('lp', 'current-password');
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Log in');
  const form = h('form', { novalidate: false, onsubmit: async (e) => {
    e.preventDefault(); showError(err, '');
    await withBusy(btn, 'Logging in...', async () => {
      try {
        const r = await api.login(email.value, pw.input.value);
        await startSession(r, nav);
      } catch (x) {
        if (x.code === 'EMAIL_NOT_VERIFIED') { pending.email = email.value.trim().toLowerCase(); pending.notice = 'We sent you a new code.'; nav('#/verify'); return; }
        showError(err, errText(x));
      }
    });
  } },
  err, field('Email', email), field('Password', pw.row), keepGuestBox(), btn);
  const notice = pending.notice; pending.notice = '';
  return card('Welcome back', notice || 'Log in to see your resumes.', form,
    [link('Forgot password?', '#/forgot'), h('span', {}, ' · '), link('Create an account', '#/register'), h('div', { class: 'auth-alt' }, guestLink(nav))]);
}

export function registerView(nav) {
  const err = errorBox();
  const name = h('input', { type: 'text', required: true, autocomplete: 'name', maxlength: 80 });
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', maxlength: 254 });
  const pw = passwordInput('rp', 'new-password');
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Create account');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); showError(err, '');
    await withBusy(btn, 'Creating...', async () => {
      try {
        const r = await api.register(name.value, email.value, pw.input.value);
        pending.email = r.email; pending.notice = r.message; nav('#/verify');
      } catch (x) { showError(err, errText(x)); }
    });
  } },
  err, field('Your name', name), field('Email', email), field('Password', pw.row),
  h('p', { class: 'muted small' }, 'At least 8 characters, with a letter and a number.'), keepGuestBox(), btn);
  return card('Create your account', 'Your resumes are saved to your account, so you can edit them on the web and on your phone.', form,
    [h('span', {}, 'Already have an account? '), link('Log in', '#/login'), h('div', { class: 'auth-alt' }, guestLink(nav))]);
}

export function verifyView(nav) {
  if (!pending.email) { nav('#/login'); return h('div'); }
  const err = errorBox();
  const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, required: true, class: 'code' });
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Verify email');
  const resend = h('button', { type: 'button', class: 'link' }, 'Send a new code');
  let timer;
  const cooldown = (s) => {
    clearInterval(timer); resend.disabled = true;
    let left = s; resend.textContent = `Send a new code (${left}s)`;
    timer = setInterval(() => { left -= 1; if (left <= 0) { clearInterval(timer); resend.disabled = false; resend.textContent = 'Send a new code'; } else resend.textContent = `Send a new code (${left}s)`; }, 1000);
  };
  cooldown(60);
  resend.addEventListener('click', async () => {
    try { await api.resend(pending.email); toast('A new code is on its way.'); cooldown(60); } catch (x) { showError(err, errText(x)); if (x.data && x.data.retryAfter) cooldown(x.data.retryAfter); }
  });
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); showError(err, '');
    await withBusy(btn, 'Checking...', async () => {
      try {
        const r = await api.verify(pending.email, code.value.trim());
        clearInterval(timer); toast('Email verified. Welcome!');
        await startSession(r, nav);
      } catch (x) { showError(err, errText(x)); }
    });
  } }, err, field('6-digit code', code), btn);
  const notice = pending.notice || 'We sent a 6-digit code to your email.'; pending.notice = '';
  return card('Check your email', `${notice} (${pending.email})`, form, [resend, h('span', {}, ' · '), link('Back to log in', '#/login')]);
}

export function forgotView(nav) {
  const err = errorBox();
  const email = h('input', { type: 'email', required: true, autocomplete: 'email', maxlength: 254, value: pending.email });
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Send code');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); showError(err, '');
    await withBusy(btn, 'Sending...', async () => {
      try { const r = await api.forgot(email.value); pending.email = email.value.trim().toLowerCase(); pending.notice = r.message; nav('#/reset'); }
      catch (x) { showError(err, errText(x)); }
    });
  } }, err, field('Email', email), btn);
  return card('Forgot your password?', 'Enter your email and we will send you a code.', form, link('Back to log in', '#/login'));
}

export function resetView(nav) {
  if (!pending.email) { nav('#/forgot'); return h('div'); }
  const err = errorBox();
  const code = h('input', { type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', pattern: '[0-9]{6}', maxlength: 6, required: true, class: 'code' });
  const pw = passwordInput('np', 'new-password');
  const btn = h('button', { type: 'submit', class: 'btn primary block' }, 'Change password');
  const form = h('form', { onsubmit: async (e) => {
    e.preventDefault(); showError(err, '');
    await withBusy(btn, 'Saving...', async () => {
      try { const r = await api.reset(pending.email, code.value.trim(), pw.input.value); pending.notice = r.message; nav('#/login'); }
      catch (x) { showError(err, errText(x)); }
    });
  } }, err, field('6-digit code', code), field('New password', pw.row), btn);
  const notice = pending.notice || 'Enter the code we emailed you.'; pending.notice = '';
  return card('Choose a new password', `${notice} (${pending.email})`, form, link('Back to log in', '#/login'));
}
