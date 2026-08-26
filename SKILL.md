---
name: meta-app-submit
description: Drive a Meta (Facebook/Instagram) App Review submission to completion in the developer portal. Use when the user says "/meta-app-submit", "submit the Meta app for review", "Meta app review", "fill the permission descriptions", "upload the demo videos for Meta", or is working through developers.facebook.com App Review tabs (Verification, App settings, Allowed usage, Data handling, Reviewer instructions). Needs the Orellius browser bridge running and a tab open on the review page. NOT for creating a Meta app, Business Manager setup, or ad-account work.
---

# Meta App Submit Skill

Automate the full Meta App Review submission for a Facebook/Instagram app - 
fill all permission descriptions, inject demo videos, check agreement checkboxes, 
and click Submit - with minimal human intervention.

## What This Skill Does

Drives the Meta developer portal at `developers.facebook.com` through all 5 review tabs:

1. **Verification** - check status (manual if blocked)
2. **App settings** - icon, URLs, category (semi-automated)
3. **Allowed usage** - per-permission: description + video + checkbox → the bulk of the work
4. **Data handling** - answer 6 data questions
5. **Reviewer instructions** - test account credentials

Then clicks **Submit for review**.

## Setup Requirements

- **Orellius Browser Bridge** running (hub.js on port 18765)
- **Tab open** at the Meta App Review page for the target app
- **Demo videos** ready as local MP4 files:
 - `ads` video: shows ads/pages/Instagram features
 - `biz` video: shows WhatsApp Business Management (separate from ads)
- **Node.js >= 20** for the batch automation CLI
- **Permissions config** - edit `config/permissions.json` to match your app's actual use cases

## Critical: No Credentials in This Skill

Test account credentials (email/password for reviewers) live in your password manager, 
**never** in this repo or any file tracked by git. When the runner needs them, 
provide them interactively or via environment variables:

```bash
export META_REVIEWER_EMAIL="reviewer@yourapp.co"
export META_REVIEWER_PASSWORD="..."  # from 1Password / Bitwarden
```

## Quick Start

### 1. Configure

```bash
cd ~/.claude/skills/meta-app-submit
npm install

# Generate meta-submit.config.json for your app
npx tsx src/cli.ts init \
  --tab <TAB_ID> \
  --ads-video /path/to/ads-demo.mp4 \
  --biz-video /path/to/biz-demo.mp4
```

Edit `meta-submit.config.json` if you need to override video paths or hub settings.

### 2. Customize permission descriptions (important!)

Edit `config/permissions.json` - replace all "KMBoards" references with your app name 
and update descriptions to match what your app actually does.
**Generic descriptions get rejected. Be specific.**

### 3. Dry run first

```bash
npx tsx src/cli.ts run --tab <TAB_ID> --dry-run
```

This prints exactly what will happen without touching the browser.

### 4. Run

```bash
npx tsx src/cli.ts run --tab <TAB_ID>
```

The runner loops through all pending permissions, opens each modal, fills the description,
injects the video (background, takes ~2s), checks the checkbox, saves, and closes the
"Processing Video" dialog before moving to the next.

### 5. Resume if interrupted

```bash
npx tsx src/cli.ts run --tab <TAB_ID> --resume
```

Run state is saved to `runs/{id}.json` after every permission. Resuming skips 
already-completed ones.

### 6. Single permission

```bash
npx tsx src/cli.ts run --tab <TAB_ID> --only whatsapp_business_management
```

---

## Commands

| Command | What it does |
|---------|-------------|
| `run --tab <id>` | Full batch loop for all pending permissions |
| `run --tab <id> --dry-run` | Print what would happen, no browser actions |
| `run --tab <id> --resume` | Skip already-completed permissions |
| `run --tab <id> --only perm1,perm2` | Process specific permissions only |
| `audit --tab <id>` | Scan tab: how many pending, is modal open, pattern health |
| `diagnose --tab <id>` | Test each DOM pattern and report pass/fail |
| `update-pattern <name> <strategy> "<js>"` | Fix a broken DOM pattern without touching source |

---

## How Video Injection Works

Meta's file upload requires a native OS picker - you can't click it programmatically.
Instead, the skill injects the video directly into the DOM:

1. `hub_inject.py` (or the TypeScript bridge in `src/bridge.ts`) connects to hub.js
2. Reads the file locally, base64-encodes it in 60KB chunks
3. Pushes chunks via JS to `window._vc[]` in the browser tab
4. Reconstructs the `File` object via the browser's `DataTransfer` API
5. Assigns it to `<input type="file">` and fires `change`/`input` events
6. React detects the file as if the user had selected it

**Speed**: 7.7MB video = 172 chunks = ~2 seconds. Run injection in background 
while filling description + checking checkbox.

### Quick injection (Python, no build needed):

```bash
python tools/hub_inject.py <TAB_ID> ads   # inject ads.mp4
python tools/hub_inject.py <TAB_ID> biz   # inject biz.mp4
```

Edit `VIDEO_PATHS` in the script to point to your local files.

---

## When Patterns Break (Meta Updates Their Portal)

Meta's portal is a React SPA with no stable CSS classes or IDs. All DOM patterns 
are externalized in `patterns/selectors.json` - when Meta updates the portal and 
a step breaks, fix the pattern there without touching TypeScript:

```bash
# 1. See which patterns are failing
npx tsx src/cli.ts diagnose --tab <TAB_ID>

# 2. Fix the broken one
npx tsx src/cli.ts update-pattern save primary \
  "document.querySelector('[data-testid=\"save-btn\"]').click(); 'clicked'"

# 3. Re-run
npx tsx src/cli.ts run --tab <TAB_ID> --resume
```

The `fallbackReport()` at the end of each run also tells you which primary patterns 
fell back to secondary strategies - a leading indicator that a primary needs refreshing.

---

## DOM Automation Patterns (Quick Reference)

All patterns assume Meta's portal at `developers.facebook.com`. Copy-paste into 
browser console to test manually.

### Click any button by visible text

```javascript
(function(text) {
  var el = Array.from(document.querySelectorAll('*')).find(function(e) {
    return e.childElementCount === 0 && e.textContent.trim() === text;
  });
  if (!el) return 'not found';
  var p = el;
  for (var i = 0; i < 10; i++) {
    if (!p) break;
    if (p.getAttribute('role') === 'button' || p.tagName === 'BUTTON' || p.getAttribute('tabindex') === '0') {
      p.click(); return 'clicked';
    }
    p = p.parentElement;
  }
  return 'no ancestor';
})('Save')
```

### Fill React textarea (bypasses controlled component)

```javascript
var ta = document.querySelector('textarea');
var setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, 'value').set;
setter.call(ta, 'Your description here');
ta.dispatchEvent(new Event('input', {bubbles: true}));
ta.dispatchEvent(new Event('change', {bubbles: true}));
```

### Check checkbox (full event chain, bypasses z-index overlays)

```javascript
var cb = document.querySelector('input[type="checkbox"]');
var r = cb.getBoundingClientRect();
var cx = r.left + r.width/2, cy = r.top + r.height/2;
['pointerdown','mousedown','pointerup','mouseup','click'].forEach(function(e) {
  cb.dispatchEvent(new MouseEvent(e, {bubbles:true, cancelable:true, view:window, clientX:cx, clientY:cy}));
});
```

### Open permission modal

```javascript
var label = 'ads_management'; // exact text from "How will this app use X?" heading
var sections = Array.from(document.querySelectorAll('*')).filter(function(el) {
  return el.childElementCount === 0 && el.textContent.trim() === 'How will this app use ' + label + '?';
});
var p = sections[0].parentElement;
for (var i = 0; i < 15; i++) {
  var btn = Array.from(p.querySelectorAll('*')).find(function(el) {
    return el.childElementCount === 0 && (el.textContent.trim() === 'Get started' || el.textContent.trim() === 'Edit');
  });
  if (btn) { btn.click(); break; }
  p = p.parentElement;
}
```

### Close "Processing Video" dialog

```javascript
var walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, null, false);
var node;
while (node = walker.nextNode()) {
  if (node.textContent.trim() === 'Close') { node.parentElement.click(); break; }
}
```

---

## Submission Flow (Manual Fallback)

If automation breaks entirely, do it manually in this order per permission:

1. Click "Get started" / "Edit" on the permission row
2. Fill the description textarea (copy from `config/permissions.json`)
3. Click the file input area and upload the demo video
4. Check the "I agree" checkbox
5. Click Save
6. Close the "Processing Video" dialog
7. Repeat for all permissions
8. Click through Data handling (6 questions) and Reviewer instructions tabs
9. On Submit page: click "Submit for review" → check Terms checkbox → click Submit

---

## What Still Requires Human Action

- **Business Verification**: legal documents (bank statement, tax cert, utility bill). 
  Meta requires a human to upload these. Cannot be automated.
- **Test user creation**: one click in the Meta portal.
- **OAuth popup during recording**: one "Allow" click.

---

## Adapting Descriptions for a New App

The descriptions in `config/permissions.json` are written for a social media management 
platform. For a different app type, edit each description to match what your app 
actually does. Key rules:

- Be specific: "KMBoards retrieves ad spend data to populate the agency dashboard" beats "we use this for analytics"
- State who authorized it: "on behalf of authenticated users who have explicitly authorized..."
- State what you don't do: "No data is sold or shared with third parties"
- Mention the exact UI feature: "the unified inbox at /messages"

Meta reviewers reject vague descriptions. The more concrete, the better.
