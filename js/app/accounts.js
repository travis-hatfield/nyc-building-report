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

async function pushToCloud(){
  if(!fbDocRef) return;
  const status = document.getElementById('authSyncStatus');
  try{
    await fbFsMod.setDoc(fbDocRef, {
      watchlist: loadWatchlist(),
      checklistState: loadChecklistState(),
      savedListings: loadSavedListings(),
      commuteAnchor: loadCommuteAnchor(),
      updatedAt: new Date().toISOString()
    });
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
      const cloudList = Array.isArray(data.watchlist) ? data.watchlist : [];
      const cloudChecklist = (data.checklistState && typeof data.checklistState === 'object') ? data.checklistState : {};
      const cloudSaved = Array.isArray(data.savedListings) ? data.savedListings : [];

      const localList = loadWatchlist();
      const mergedList = [...cloudList];
      localList.forEach(item => { if(!mergedList.some(x => x.id === item.id)) mergedList.push(item); });
      persistWatchlist(mergedList); // this itself calls pushToCloud() again once fbUser is set — fine, idempotent

      const localSaved = loadSavedListings();
      const mergedSaved = [...cloudSaved];
      localSaved.forEach(item => { if(!mergedSaved.some(x => x.id === item.id)) mergedSaved.push(item); });
      persistSavedListings(mergedSaved);
      renderSavedListings();

      localStorage.setItem(CHECKLIST_STATE_KEY, JSON.stringify({...cloudChecklist, ...loadChecklistState()}));
      renderChecklist();

      // Commute anchor: cloud wins if it's set and local isn't. If both are set,
      // local wins on the assumption the user updated it since their last sync.
      // (Unlike watchlist/savedListings, this is a single record — no merge.)
      const localCommute = loadCommuteAnchor();
      if(data.commuteAnchor && typeof data.commuteAnchor === 'object' && !localCommute){
        persistCommuteAnchor(data.commuteAnchor);
      }
    } else {
      await pushToCloud(); // first sign-in on this account — seed the cloud doc from local data
    }
    if(document.getElementById('tab-watchlist').classList.contains('active')) renderWatchlistPanel();
    if(status) status.textContent = 'Synced';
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
