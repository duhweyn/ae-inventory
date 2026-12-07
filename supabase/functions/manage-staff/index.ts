// manage-staff: lets a business owner create and manage staff logins.
// Creating a login, changing someone's email or password, and blocking sign-in need the secret key,
// so this runs on the server. The app calls it with the owner's session; every action checks that
// the caller is an active owner and that the person belongs to the same business.
//
// Body: { action, ... }
//   create          { full_name, username, email, password, role }   -> { id }
//   info            { id }                                           -> { email, last_sign_in_at, created_at }
//   update          { id, full_name?, username?, email?, role? }     -> { ok }
//   set_active      { id, active }                                   -> { ok }
//   reset_password  { id, password }                                 -> { ok }
//   remove          { ids: [] }                                      -> { removed: [] }
//   delete_account  { confirm: 'DELETE' }  (any signed-in person)    -> { deleted: 'account' | 'business' }
import { createClient } from 'npm:@supabase/supabase-js@2';

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, 'Content-Type': 'application/json' } });
class Problem extends Error { constructor(message: string, public status = 400) { super(message); } }

const url = Deno.env.get('SUPABASE_URL')!;
const secretKey = (() => {
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') || '{}').default; } catch { return undefined; }
})() || Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
const admin = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });

const MIN_PASSWORD = 8;
const BLOCKED = '876000h';   // about 100 years: a deactivated person cannot sign in until reactivated
const USERNAME = /^[a-z0-9._-]{3,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const text = (v: unknown) => typeof v === 'string' ? v.trim() : '';
const roleOf = (v: unknown) => {
  const r = text(v).toLowerCase();
  if (r !== 'owner' && r !== 'staff') throw new Problem('Pick a role.');
  return r;
};
const checkName = (v: unknown) => {
  const n = text(v).replace(/\s+/g, ' ');
  if (!n || n.length > 80) throw new Problem('Enter a full name.');
  return n;
};
const checkUsername = (v: unknown) => {
  const u = text(v).toLowerCase();
  if (!USERNAME.test(u)) throw new Problem('Usernames use 3 to 30 letters, numbers, dots, dashes or underscores.');
  return u;
};
const checkEmail = (v: unknown) => {
  const e = text(v).toLowerCase();
  if (!EMAIL.test(e)) throw new Problem('Enter a valid email address.');
  return e;
};
const checkPassword = (v: unknown) => {
  const p = typeof v === 'string' ? v : '';
  if (p.length < MIN_PASSWORD) throw new Problem(`Password must be at least ${MIN_PASSWORD} characters.`);
  return p;
};
const authMessage = (error: { message?: string; code?: string }) => {
  const m = error.message || '';
  if (error.code === 'email_exists' || /already been registered|already exists/i.test(m)) return 'Another account already uses that email.';
  if (error.code === 'weak_password' || /password/i.test(m)) return m || 'Choose a stronger password.';
  return m || 'Something went wrong.';
};

async function usernameFree(username: string, except?: string) {
  let q = admin.from('profiles').select('id').eq('username', username);
  if (except) q = q.neq('id', except);
  const { data, error } = await q;
  if (error) throw error;
  if (data.length) throw new Problem('That username is taken.');
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return reply({ error: 'Use POST.' }, 405);
  try {
    // Who is calling? The app sends the signed-in owner's access token.
    const token = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
    if (!token) throw new Problem('Please log in again.', 401);
    const { data: auth, error: authError } = await admin.auth.getUser(token);
    if (authError || !auth.user) throw new Problem('Please log in again.', 401);
    const { data: me } = await admin.from('profiles').select('id, business_id, role, active').eq('id', auth.user.id).maybeSingle();
    const body = await req.json().catch(() => ({}));
    const action = text(body.action);

    // Anyone can delete their own account. The last owner deleting theirs deletes the whole business.
    if (action === 'delete_account') {
      if (text(body.confirm) !== 'DELETE') throw new Problem('Type DELETE to confirm.');
      if (!me) {   // a login that never got a business: just remove it
        const { error } = await admin.auth.admin.deleteUser(auth.user.id);
        if (error) throw error;
        return reply({ deleted: 'account' });
      }
      const { data: others, error } = await admin.from('profiles').select('id, role, active').eq('business_id', me.business_id).neq('id', me.id);
      if (error) throw error;
      const lastOwner = me.role === 'owner' && !others.some(p => p.role === 'owner' && p.active);
      if (!lastOwner) {
        const { error: e } = await admin.auth.admin.deleteUser(me.id);   // the profile goes with it; audit entries keep the name
        if (e) throw e;
        return reply({ deleted: 'account' });
      }
      const { error: purgeError } = await admin.rpc('purge_business', { p_business: me.business_id });
      if (purgeError) throw purgeError;
      for (const id of [...others.map(p => p.id), me.id]) {
        const { error: e } = await admin.auth.admin.deleteUser(id);
        if (e) console.error('delete login', id, e);
      }
      return reply({ deleted: 'business', people: others.length + 1 });
    }

    if (!me || !me.active || me.role !== 'owner') throw new Problem('Only the owner can manage employees.', 403);

    // Someone else in the owner's business (never the owner themself).
    const member = async (id: unknown) => {
      const key = text(id);
      if (!key) throw new Problem('Pick an employee.');
      if (key === me.id) throw new Problem('You cannot change your own login here. Use Account instead.');
      const { data } = await admin.from('profiles').select('id, business_id, full_name, role, active').eq('id', key).maybeSingle();
      if (!data || data.business_id !== me.business_id) throw new Problem('That employee was not found.', 404);
      return data;
    };

    if (action === 'create') {
      const full_name = checkName(body.full_name), username = checkUsername(body.username);
      const email = checkEmail(body.email), password = checkPassword(body.password), role = roleOf(body.role);
      await usernameFree(username);
      const { data: made, error } = await admin.auth.admin.createUser({
        email, password, email_confirm: true, user_metadata: { full_name, username },
      });
      if (error || !made.user) throw new Problem(authMessage(error || {}));
      const { error: profileError } = await admin.from('profiles')
        .insert({ id: made.user.id, business_id: me.business_id, full_name, username, role, active: true });
      if (profileError) {
        await admin.auth.admin.deleteUser(made.user.id);   // undo the login so nothing is left half made
        if (profileError.code === '23505') throw new Problem('That username is taken.');
        throw profileError;
      }
      return reply({ id: made.user.id });
    }

    if (action === 'info') {
      const p = await member(body.id);
      const { data, error } = await admin.auth.admin.getUserById(p.id);
      if (error) throw error;
      return reply({ email: data.user.email, last_sign_in_at: data.user.last_sign_in_at, created_at: data.user.created_at });
    }

    if (action === 'update') {
      const p = await member(body.id);
      const changes: Record<string, string> = {};
      if ('full_name' in body) changes.full_name = checkName(body.full_name);
      if ('username' in body) { changes.username = checkUsername(body.username); await usernameFree(changes.username, p.id); }
      if ('role' in body) changes.role = roleOf(body.role);
      if ('email' in body) {
        const email = checkEmail(body.email);
        const { error } = await admin.auth.admin.updateUserById(p.id, { email, email_confirm: true });
        if (error) throw new Problem(authMessage(error));
      }
      if (Object.keys(changes).length) {
        const { error } = await admin.from('profiles').update(changes).eq('id', p.id);
        if (error) throw error.code === '23505' ? new Problem('That username is taken.') : error;
      }
      return reply({ ok: true });
    }

    if (action === 'set_active') {
      const p = await member(body.id);
      const active = body.active === true;
      const { error } = await admin.auth.admin.updateUserById(p.id, { ban_duration: active ? 'none' : BLOCKED });
      if (error) throw error;
      const { error: e2 } = await admin.from('profiles').update({ active }).eq('id', p.id);
      if (e2) throw e2;
      return reply({ ok: true });
    }

    if (action === 'reset_password') {
      const p = await member(body.id);
      const { error } = await admin.auth.admin.updateUserById(p.id, { password: checkPassword(body.password) });
      if (error) throw new Problem(authMessage(error));
      return reply({ ok: true });
    }

    if (action === 'remove') {
      const ids = Array.isArray(body.ids) ? body.ids : [body.id];
      const people = [];
      for (const id of ids) people.push(await member(id));   // check them all before removing any
      const removed: string[] = [];
      for (const p of people) {
        // Their audit entries stay, with their name kept on each entry.
        const { error } = await admin.auth.admin.deleteUser(p.id);
        if (error) throw error;
        removed.push(p.id);
      }
      return reply({ removed });
    }

    throw new Problem('Unknown action.');
  } catch (error) {
    if (error instanceof Problem) return reply({ error: error.message }, error.status);
    console.error(error);
    return reply({ error: 'Something went wrong. Please try again.' }, 500);
  }
});
