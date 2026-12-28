// Accounts: Google sign-in and cloud sync (Firebase Auth and Firestore).
// Loaded as a plain script by index.html; the order there matters (see README.md).
"use strict";

// ---------- Accounts: Google sign-in + cloud sync (Firebase Auth + Firestore) ----------
// Loaded via dynamic import() from inside this classic script (not a <script type="module">)
// so it can share scope directly with loadWatchlist/persistWatchlist/renderWatchlistPanel/
// loadChecklistState/renderChecklist above rather than needing a window-global bridge.
//
// This apiKey is a public client identifier, not a secret — Firebase access control is
// enforced by Firestore security rules (each user can only read/write their own document),
// not by hiding this value. Safe to have visible in client-side JS.
const firebaseConfig = {
  apiKey: "AIzaSyCXE3Eek_b6ZY8_AdpAtSsQD08LtxSyxYQ",
  authDomain: "nyc-bulding-report.firebaseapp.com",
  projectId: "nyc-bulding-report",
  storageBucket: "nyc-bulding-report.firebasestorage.app",
  messagingSenderId: "567105277720",
  appId: "1:567105277720:web:f39e77008a84cbce4ad86d"
  // measurementId intentionally omitted — this app doesn't use Firebase Analytics.
};
const FB_SDK = 'https://www.gstatic.com/firebasejs/11.6.0/';
// fbAuth/fbDb/fbUser/fbDocRef/fbAuthMod/fbFsMod are declared near the top of this
// script (see comment there) so persistWatchlist's early call doesn't hit the TDZ.

function renderAuthArea(){
  const area = document.getElementById('authArea');
  if(!area) return;
  if(fbUser){
    area.innerHTML = `
        ${fbUser.photoURL ? `<img src="${esc(fbUser.photoURL)}" alt="">` : ''}
        <span class="auth-name">${esc(fbUser.displayName || fbUser.email || 'Signed in')}</span>
        <span class="auth-sync" id="authSyncStatus">Syncing…</span>
        <button type="button" class="secondary" id="signOutBtn">Sign out</button>
      `;
    document.getElementById('signOutBtn').addEventListener('click', () => {
      fbAuthMod.signOut(fbAuth).catch(err => console.error('Sign-out failed', err));
    });
  } else {
    area.innerHTML = `
        <button type="button" class="secondary" id="signInBtn">Sign in with Google</button>
        <span class="auth-sync">Saved on this device only</span>
      `;
    document.getElementById('signInBtn').addEventListener('click', () => {
      if(!fbAuthMod || !fbAuth){
        alert('Sign-in is still loading — try again in a moment.');
        return;
      }
      const provider = new fbAuthMod.GoogleAuthProvider();
      fbAuthMod.signInWithPopup(fbAuth, provider).catch(err => {
        console.error('Sign-in failed', err);
        alert('Sign-in failed: ' + err.message);
      });
    });
  }
}
renderAuthArea(); // paint the signed-out state immediately, before Firebase finishes loading

// ---------- Merging this device with the cloud copy ----------
// Lists merge by id. A union alone would bring back anything deleted on another device,
// so each deletion is remembered as {id: when} and synced along with the lists. An item
// saved again after it was deleted stays.
const DELETIONS_KEY = 'nycAptDeletions';
const DELETIONS_KEEP_MS = 365 * 86400000;
function loadDeletions(){
  try{
    const d = JSON.parse(localStorage.getItem(DELETIONS_KEY)) || {};
    return {watchlist: d.watchlist || {}, savedListings: d.savedListings || {}};
  }catch(e){ return {watchlist:{}, savedListings:{}}; }
}
function recordDeletion(list, id){
  const d = loadDeletions();
  d[list][id] = new Date().toISOString();
  localStorage.setItem(DELETIONS_KEY, JSON.stringify(d));
}
function mergeDeletions(a = {}, b = {}){
  const out = {};
  const cutoff = new Date(Date.now() - DELETIONS_KEEP_MS).toISOString();
  [a, b].forEach(m => Object.entries(m || {}).forEach(([id, at]) => {
    if(at > cutoff && !(out[id] >= at)) out[id] = at;
  }));
  return out;
}
// Items in `first` win over the same id in `second`, unless the second was edited later.
function mergeById(first, second, deleted){
  const merged = [...first];
  second.forEach(item => {
    const at = merged.findIndex(x => x.id === item.id);
    if(at === -1) merged.push(item);
    else if((item.updatedAt || '') > (merged[at].updatedAt || '')) merged[at] = item;
  });
  return merged.filter(x => !(deleted[x.id] && deleted[x.id] >= (x.savedAt || '')));
}
// `prefer` says whose copy of the same item wins: 'local' when saving a change made
// here, 'cloud' right after sign-in.
function mergeWithCloud(cloud, prefer){
  const c = cloud || {};
  const mine = loadDeletions();
  const deletions = {
    watchlist: mergeDeletions(mine.watchlist, c.deletions?.watchlist),
    savedListings: mergeDeletions(mine.savedListings, c.deletions?.savedListings)
  };
  const lists = (local, remote, deleted) => {
    const r = Array.isArray(remote) ? remote : [];
    return prefer === 'local' ? mergeById(local, r, deleted) : mergeById(r, local, deleted);
  };
  return {
    deletions,
    watchlist: lists(loadWatchlist(), c.watchlist, deletions.watchlist),
    savedListings: lists(loadSavedListings(), c.savedListings, deletions.savedListings)
  };
}
// Stores a merge on this device without starting another push.
function applyMerge(m){
  localStorage.setItem(DELETIONS_KEY, JSON.stringify(m.deletions));
  localStorage.setItem(WATCHLIST_KEY, JSON.stringify(m.watchlist));
  localStorage.setItem(SAVED_LISTINGS_KEY, JSON.stringify(m.savedListings));
  document.getElementById('watchlistCount').textContent = m.watchlist.length ? `(${m.watchlist.length})` : '';
  document.getElementById('savedListingsCount').textContent = m.savedListings.length ? `(${m.savedListings.length})` : '';
}

async function pushToCloud(){
  if(!fbDocRef) return;
  const ref = fbDocRef;
  const status = document.getElementById('authSyncStatus');
  try{
    // Read and write together, so a push from a device that has been open for a while
    // can't overwrite what another device changed since.
    let cloud = null;
    await fbFsMod.runTransaction(fbDb, async tx => {
      const snap = await tx.get(ref);
      cloud = snap.exists() ? snap.data() : null;
      tx.set(ref, {
        ...mergeWithCloud(cloud, 'local'),
        checklistState: loadChecklistState(),
        commuteAnchor: loadCommuteAnchor(),
        updatedAt: new Date().toISOString()
      });
    });
    if(ref !== fbDocRef) return; // signed out meanwhile
    applyMerge(mergeWithCloud(cloud, 'local')); // re-reads this device, in case it changed during the push
    if(status) status.textContent = 'Synced';
  }catch(e){
    console.error('Cloud sync (push) failed', e);
    if(status) status.textContent = 'Sync error — saved on this device only';
  }
}

// Runs once right after sign-in. Cloud data (if any) is merged with whatever's
// already on this device — by id, per collection — rather than one silently
// overwriting the other, so saving addresses or listings before ever signing
// in doesn't lose them.
async function syncFromCloudOnSignIn(){
  if(!fbDocRef) return;
  const status = document.getElementById('authSyncStatus');
  try{
    const snap = await fbFsMod.getDoc(fbDocRef);
    if(snap.exists()){
      const data = snap.data() || {};
      const cloudChecklist = (data.checklistState && typeof data.checklistState === 'object') ? data.checklistState : {};
      localStorage.setItem(CHECKLIST_STATE_KEY, JSON.stringify({...cloudChecklist, ...loadChecklistState()}));
      renderChecklist();

      // Commute anchor: cloud wins if it's set and local isn't. If both are set,
      // local wins on the assumption the user updated it since their last sync.
      // (Unlike watchlist/savedListings, this is a single record — no merge.)
      const localCommute = loadCommuteAnchor();
      if(data.commuteAnchor && typeof data.commuteAnchor === 'object' && !localCommute){
        persistCommuteAnchor(data.commuteAnchor);
      }
      applyMerge(mergeWithCloud(data, 'cloud'));
      renderSavedListings();
      if(typeof syncAlertBuildings === 'function') syncAlertBuildings();
    }
    await pushToCloud(); // seeds the cloud on a first sign-in, otherwise saves the merge
    if(document.getElementById('tab-watchlist').classList.contains('active')) renderWatchlistPanel();
  }catch(e){
    console.error('Cloud sync (pull) failed', e);
    if(status) status.textContent = 'Sync error — using this device\'s saved data';
  }
}

async function initFirebase(){
  try{
    const [appMod, authMod, fsMod] = await Promise.all([
      import(FB_SDK + 'firebase-app.js'),
      import(FB_SDK + 'firebase-auth.js'),
      import(FB_SDK + 'firebase-firestore.js')
    ]);
    const app = appMod.initializeApp(firebaseConfig);
    fbAuth = authMod.getAuth(app);
    fbDb = fsMod.getFirestore(app);
    fbAuthMod = authMod;
    fbFsMod = fsMod;

    authMod.onAuthStateChanged(fbAuth, user => {
      fbUser = user;
      renderAuthArea();
      if(user){
        fbDocRef = fsMod.doc(fbDb, 'users', user.uid);
        syncFromCloudOnSignIn();
      } else {
        fbDocRef = null;
      }
    });
  }catch(e){
    console.error('Firebase failed to load — falling back to device-only storage.', e);
    const area = document.getElementById('authArea');
    if(area) area.innerHTML = `<span class="auth-sync">Cloud sign-in unavailable right now — your data still saves on this device.</span>`;
  }
}
// Deferred to window.load, same reasoning as the service worker registration
// below: this pulls in 3 Firebase ESM modules from a CDN that the large
// majority of visits never touch (most sessions never sign in — Watchlist/
// notes already work fully device-local without it). Firing it immediately
// at script-top competed with the initial report render for network and
// main-thread time on every single page load, for a feature only signed-in
// users benefit from. Deferring costs those users a few hundred ms before
// auto-sign-in restores (imperceptible — it was never gating anything on
// screen), and costs everyone else nothing.
if(document.readyState === 'complete'){
  initFirebase();
} else {
  window.addEventListener('load', initFirebase);
}
