// Kompatibilitaetsadapter: Die bestehende Lernplattform nutzt eine kleine Supabase-aehnliche API.
// Authentifizierung und Daten laufen tatsaechlich ueber Firebase Authentication und Cloud Firestore.
(function () {
  if (!window.firebase || !window.BF_CONFIG || !window.BF_CONFIG.apiKey || !window.BF_CONFIG.authDomain || !window.BF_CONFIG.projectId) return;
  const app = firebase.apps.length ? firebase.app() : firebase.initializeApp(window.BF_CONFIG);
  const auth = app.auth();
  const db = app.firestore();

  function result(data, error = null) { return { data, error }; }
  function makeError(e) { return { message: e && e.message ? e.message : String(e), code: e && e.code }; }
  function publicUser(u) { return u ? { id: u.uid, uid: u.uid, email: u.email || "" } : null; }

  class Query {
    constructor(table) { this.table = table; this.action = "select"; this.payload = null; this.filters = []; this.sort = null; this.wantSingle = false; }
    select() { return this; }
    eq(field, value) { this.filters.push([field, value]); return this; }
    order(field, options = {}) { this.sort = [field, options.ascending !== false]; return this; }
    single() { this.wantSingle = true; return this.execute(); }
    maybeSingle() { this.wantSingle = true; return this.execute(true); }
    insert(payload) { this.action = "insert"; this.payload = payload; return this; }
    upsert(payload) { this.action = "upsert"; this.payload = payload; return this; }
    async execute(allowEmpty = false) {
      try {
        const col = db.collection(this.table);
        if (this.action === "insert" || this.action === "upsert") {
          const rows = Array.isArray(this.payload) ? this.payload : [this.payload];
          const saved = [];
          for (const original of rows) {
            const row = { ...original };
            let ref;
            if (this.table === "profiles" && row.id) ref = col.doc(String(row.id));
            else if (this.table === "room_members" && row.room_id && row.user_id) ref = col.doc(String(row.room_id) + "_" + String(row.user_id));
            else if (this.table === "study_rooms" && row.id) ref = col.doc(String(row.id));
            else if (row.id && this.action === "upsert") ref = col.doc(String(row.id));
            else ref = col.doc();
            const data = { ...row, id: row.id || ref.id };
            if (this.table === "study_rooms" && !data.created_at) data.created_at = new Date().toISOString();
            if (this.action === "upsert") await ref.set(data, { merge: true });
            else await ref.set(data);
            saved.push(data);
          }
          return result(Array.isArray(this.payload) ? saved : saved[0]);
        }
        let rows = [];
        // Profile werden unter der Firebase-UID als Dokument-ID gespeichert.
        // Ein Collection-Query auf das Feld "id" kann durch Firestore-Regeln
        // abgelehnt werden, weil Regeln die Dokument-ID absichern.
        const profileId = this.table === "profiles" && this.filters.find(([field]) => field === "id");
        if (profileId) {
          const snap = await col.doc(String(profileId[1])).get();
          rows = snap.exists ? [{ id: snap.id, ...snap.data() }] : [];
        } else {
          let query = col;
          for (const [field, value] of this.filters) query = query.where(field, "==", value);
          if (this.sort) query = query.orderBy(this.sort[0], this.sort[1] ? "asc" : "desc");
          const snap = await query.get();
          rows = snap.docs.map(d => ({ id: d.id, ...d.data() }));
        }
        if (this.wantSingle) {
          if (!rows.length && allowEmpty) return result(null);
          if (rows.length !== 1) throw new Error(rows.length ? "Es wurden mehrere Datensaetze gefunden." : "Datensatz nicht gefunden.");
          return result(rows[0]);
        }
        return result(rows);
      } catch (e) { return result(null, makeError(e)); }
    }
    then(resolve, reject) { return this.execute().then(resolve, reject); }
  }

  const api = {
    auth: {
      signUp: async ({ email, password }) => {
        try { const cred = await auth.createUserWithEmailAndPassword(email, password); return { data: { user: publicUser(cred.user), session: cred.user ? { user: publicUser(cred.user) } : null }, error: null }; }
        catch (e) { return { data: { user: null, session: null }, error: makeError(e) }; }
      },
      signInWithPassword: async ({ email, password }) => {
        try { const cred = await auth.signInWithEmailAndPassword(email, password); return { data: { user: publicUser(cred.user), session: { user: publicUser(cred.user) } }, error: null }; }
        catch (e) { return { data: { user: null, session: null }, error: makeError(e) }; }
      },
      resetPasswordForEmail: async email => {
        try { await auth.sendPasswordResetEmail(email); return { error: null }; }
        catch (e) { return { error: makeError(e) }; }
      },
      signOut: async () => { try { await auth.signOut(); return { error: null }; } catch (e) { return { error: makeError(e) }; } },
      getSession: async () => { try { const u = await new Promise((resolve, reject) => { let unsubscribe = null; unsubscribe = auth.onAuthStateChanged(value => { if (unsubscribe) unsubscribe(); resolve(value); }, error => { if (unsubscribe) unsubscribe(); reject(error); }); }); const normalized = publicUser(u); return { data: { session: normalized ? { user: normalized } : null }, error: null }; } catch (e) { return { data: { session: null }, error: makeError(e) }; } },
      onAuthStateChange: callback => {
        const unsubscribe = auth.onAuthStateChanged(u => callback(u ? "SIGNED_IN" : "SIGNED_OUT", publicUser(u) ? { user: publicUser(u) } : null));
        return { data: { subscription: { unsubscribe } } };
      }
    },
    from: table => new Query(table)
  };
  window.BF_FIREBASE_ADAPTER = { create: () => api };
})();
