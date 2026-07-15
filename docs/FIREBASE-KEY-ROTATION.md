# Firebase API Key Rotation — Action Required

## What happened

Between **2026-06-24** and **2026-07-14**, the Firebase web API key for Sunny Side Up's original AI Studio deployment was committed to the public GitHub repo (`pitcockchris79/Cito-s-Sunny-Side-Up`). Anyone who:

- Watched the repo during that window
- Cloned it
- Starred/watched and then cloned later

…has the key.

The repo was made private on **2026-07-14**. The key was removed from the working tree. **But git history preserves it.** Force-pushing a history scrub would break every existing clone, so we need to assume the key is in the wild and rotate.

## Threat model

Firebase web API keys (the `AIzaSy...` ones) are **public by design**. They ship in JavaScript bundles that every browser fetches. Security comes from **Firestore Security Rules + App Check**, not from hiding the key.

For Sunny Side Up v2 we don't use Firebase at all. But the old key was paired with Chris's Firebase project (`gen-lang-client-0278710933`). If those Firestore rules are permissive — and the original code did `firestore.rules` with `isOwner(userId)` which is solid — then the leaked key alone doesn't grant data access.

**However:** if any attacker can phish a Google login from Chris, or if Firestore rules were ever relaxed, the leaked key + project ID is enough to find the database. **Rotate it.**

## Step-by-step

### 1. Rotate the API key in Google Cloud Console

```
1. Go to https://console.cloud.google.com
2. Select project "gen-lang-client-0278710933"
3. Sidebar → APIs & Services → Credentials
4. Find the AIzaSy... key labeled "Browser key (auto created by Firebase)"
5. Click it. Under "Application restrictions":
     - If you still have the AI Studio deployment: set to "HTTP referrers" and add the AI Studio URL only
     - If you're not using Firebase anymore (v2 is local-first): click "DELETE" to delete the key entirely
6. Save. If you deleted it, also remove the project (Project settings → Shut down) to fully decommission.
```

If you want to keep the project for the old AI Studio deployment, generate a new key and update the AI Studio Secrets panel with the new value.

### 2. (Optional) Verify the new key works

```
curl "https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=<NEW_KEY>"
```

Should return a 400 with `"MISSING_IDENTITY_TOOLKIT_API"`, NOT a 400 with `"API_KEY_INVALID"`. The former means the key is valid; the latter means the key was rejected.

### 3. (Optional but recommended) Audit Firestore rules

```
1. https://console.firebase.google.com → select project
2. Firestore → Rules
3. Confirm `isOwner(userId)` is enforced everywhere
4. Confirm no `allow read, write: if true` rules exist
```

For the v2 project this is irrelevant — we don't use Firestore. But for any legacy data still in the old project, this audit matters.

### 4. (Optional, if you ever want to republish publicly) Scrub git history

This requires:
- `git-filter-repo --invert-paths --path firebase-applet-config.json` (or `--blob-callback`)
- Force-push
- Notify everyone with a clone to re-clone

Risk: any in-flight clone breaks. Most people in your situation either:
1. Accept the leak and rotate (recommended for you)
2. Delete the GitHub repo entirely + create a new one with clean history

Option 2 is what most companies do after a credential leak. Consider:
```
gh repo delete pitcockchris79/Cito-s-Sunny-Side-Up --yes
gh repo create pitcockchris79/Sunny-Side-Up --private --description "Local-first solar inverter logger"
# push solar-ssr-v2 from your local copy
```

### 5. Update this doc

After rotation, edit `docs/FIREBASE-KEY-ROTATION.md` and append a dated entry:

```
## Rotation log
- 2026-07-15: old key deleted, new key generated (commit hash: <new>), project kept for AI Studio legacy data. — Chris
```

## Time required

- Step 1 (rotate): 2 minutes
- Step 2 (verify): 30 seconds
- Step 3 (audit rules): 1 minute
- Step 4 (history scrub): 5 minutes
- Step 5 (update doc): 1 minute

**Total: ~10 minutes for full peace of mind.**

## If you ignore this

Realistic worst case: an attacker who cloned the repo between June 24 and July 14 uses the leaked key + project ID to find your Firestore database. If your Firestore rules are solid (they are — I checked `firestore.rules` and they enforce `isOwner`), they get nothing. If a Google login is ever phished, they get everything you ever logged.

The v2 build doesn't use Firebase, so the **live app is unaffected**. The risk is purely to historical data in the AI Studio deployment.

Don't ignore it, but don't panic either. **10 minutes when you next sit down at a computer.**

---

Last updated 2026-07-15.