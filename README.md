# Your brain-scan website

Visitors land on a 3D brain. Scrolling moves an MRI-style cutting plane down through it, and the slice on the cut face is a real T1 MRI. Pins sit in the regions that match each accomplishment. They light up and show a label as the slice reaches them, and clicking one slides in a side panel with its story, pictures and links. The inside is 3D too: the ventricles and folds open up as real hollows. Every pin belongs to one or more colour-coded categories: a pin's colour is a mix of all of its categories. Click one or several in the list at the bottom of the page and only those pins are highlighted, in just those colours, and the Index lists only them (press Index again, or *Show all*, for the full list). Your latest update drifts across the background the first time someone visits.

Everything is plain files: no build step, no server, nothing to install. The whole page is about 440 KB, and the brain is a pre-built mesh rather than something computed on the visitor's machine, so it runs smoothly on ordinary laptops and phones.

```
index.html          the site
admin.html          the editor (only you use this)
content/
  content.js        all your words, pins, links and settings (the editor writes this)
  images/           pictures you add (the editor resizes and compresses them)
  files/            put a CV PDF or other downloads here
  backups/          a copy of content.js from before each save (not published)
assets/             code, styles and the brain itself (you never need to touch these)
```

---

## Updating your site (the whole routine)

1. **Open `admin.html` in Chrome** (or Edge, Arc, Brave). Double-clicking works. If it opens in Safari, right-click the file → *Open With* → *Google Chrome*.
2. Click **Connect website folder** (top right) and choose this folder. You only do this once; after that it remembers (at most one click on **Reconnect folder**).
3. Edit in the tabs: **Pins · Links · Look · Site info**. The preview on the right updates as you type, and you can click a pin in the preview to edit it.
4. Press **Save** (⌘S). It writes straight into this folder: `content/content.js` plus any pictures in `content/images/`.
5. *(Once the site is live)* open **GitHub Desktop** → write a one-line summary → **Commit to main** → **Push origin**. The live site updates in about a minute.

You can double-click `index.html` at any time to see the real site locally. The code (`index.html`, `assets/`) never needs touching for content changes. If the code itself gets updated, your words and pictures stay put, because they live only in `content/`.

### Adding a pin

*Pins* tab → **+ New pin**, then the steps:

1. **Where in the brain**: pick a region (each has a one-line description of what it does). Click the three MRI slices to fine-tune the spot, or scroll on a slice to move through it. **Onto surface** moves the pin onto the outside of the brain, so it's visible before anyone scrolls.
2. **Title**
3. **Category**: pick the main one, then tick others under *Also belongs to* if it fits more than one. The pin's colour is a mix of all of them.
4. **Pictures** (optional): a **main picture** shown under the title, plus **more pictures** (as many as you like) shown as a grid. Visitors can click any of them to see it full screen. Every picture is resized and converted to WebP automatically, so a 5 MB phone photo becomes about 200 KB, and location data (GPS) is removed.
5. **Description**: `**bold**`, `*italic*`, `[link text](https://…)`, a blank line for a new paragraph, `- ` for a list.
6. **Links** (optional): shown at the bottom of the side panel. Click the small square next to a link to give it a picture; it then becomes a card people can press (great for a paper, poster or project page). Without a picture it's a plain button. Press 📎 to attach a PDF instead of typing an address.

To rename, recolour, reorder, add or remove categories, open **Categories** at the top of the pin list.

Under **Date, side-panel background & more**: the date shown under the title, a background picture just for this pin's side panel, a custom pin colour (used if the pin has no category, or if *Look → Pin colours* is set to *Each pin's own*), and **Draft**, which hides a pin from visitors while you work on it.

Click a pin in the preview to jump to its editor.

### Links

The *Links* tab holds your site-wide links (LinkedIn, email, CV, papers…). Each one has a **picture to press**, a label, an address and an optional caption. They appear as picture tiles in the **Links** panel (top-right menu) and as buttons in the About section. Use ↑/↓ to reorder. A link without an address stays hidden. For email use `mailto:you@example.com`.

**PDFs (CV, posters, papers):** press **📎 Attach PDF** next to the address on any link, in the Links tab or on a pin. The editor copies the PDF into `content/files/` and points the link at it; visitors who press the link get the PDF in a new tab, with the browser's own viewer on phones too. To update a CV, attach the new version under the same file name and choose **Replace**, and every link to it gets the new version. Keep PDFs under ~20 MB (Preview → File → Export → *Reduce File Size* shrinks them). Everything in `content/files/` is published, so don't attach anything private; a CV with your phone number on it would be public. The Publish tab lists your PDFs and flags any that nothing links to anymore.

### Announcing a new update

In any pin, press **Announce**. Visitors then see it drift across the background behind the brain (once per visitor, per update), plus a "New" pill at the top that opens it. It stops showing after 45 days by default. You can change that, or turn the drift off, under *Look → New-update banner*.

### Look

Theme presets, colours (accent, pins, background, text, brain), brain surface style, slice colour map and contrast, the **inside of the brain** (3D or the original flat slice, how deep the relief is), whether pins show a mix of their categories, only the main one, or their own colour, the clickable category list, how visible the cut-away "ghost" is, a **page background picture** and a **side-panel background picture** (each with darken and blur), sway, cursor tilt, pin pulse, film grain, vignette, fonts, the starting scan direction (top→bottom, front→back, left→right), and how long the scroll is. None of these change the structure of the site.

### Site info

Your name, tagline, intro line, the About section at the bottom (text and photo), and the search & sharing details.

---

## Publishing: first time (about 20 minutes)

This uses **GitHub Pages**: free, fast, and it gives you a one-click update routine afterwards.

**0. Move this folder off the iCloud Desktop.** Your Desktop syncs to iCloud, and iCloud and git don't get along: it offloads files and creates duplicate "conflicted" copies. Drag the `website` folder somewhere like `~/Sites/` (create it in your home folder) or `~/Developer/`. You can rename it too, e.g. `colin-website`.

**1. Make a GitHub account** at github.com. Then apply for the **GitHub Student Developer Pack** at education.github.com/pack with your Yale email. It's free, and it includes GitHub Pro and a free domain for a year (Namecheap `.me`, plus other registrars' offers).

**2. Install GitHub Desktop** (desktop.github.com) and sign in.
- *File → Add Local Repository…* → choose the website folder → it will offer to **create a repository** here. Accept (name it e.g. `colin-website`).
- Click **Publish repository**. Untick "Keep this code private" unless you have GitHub Pro from the Student Pack. Free accounts can only use Pages on public repositories.

**3. Turn on GitHub Pages.** On github.com, open the repository → **Settings → Pages** → *Source: Deploy from a branch* → Branch **main**, folder **/(root)** → **Save**. After a minute or two your site is live at `https://YOUR-USERNAME.github.io/colin-website/`.
*(Tip: if you name the repository exactly `YOUR-USERNAME.github.io`, the address becomes `https://YOUR-USERNAME.github.io/`.)*

**4. Optional: your own domain** (e.g. `colingeorge.com`, roughly $10–15 a year, or the free `.me` from the Student Pack).
- In **Settings → Pages → Custom domain**, type the domain and **Save** *first*. GitHub recommends adding it there before touching DNS.
- At your domain registrar's DNS settings, add four **A** records for `@` pointing to `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`, plus a **CNAME** record `www` → `YOUR-USERNAME.github.io`.
- DNS can take up to a day. Once GitHub shows the check passed, tick **Enforce HTTPS**.

**5. Finish the details.** In the editor's *Site info*, fill in **Website address** (your github.io or custom domain) and press **Make one from the preview** for the share picture. That gives iMessage, LinkedIn and others a proper preview card. Save, then push (below).

## Publishing: every update after that

1. **Save** in the editor.
2. In **GitHub Desktop**, type a short summary (e.g. "Add Quraishi lab poster"), click **Commit to main**, then **Push origin**.
3. The live site updates in about a minute. Browsers can cache the old version for a few minutes, so if you don't see it, hard-refresh (⌘⇧R).

The editor's *Publish* tab has a checklist (missing descriptions, empty links, drafts, unsaved changes), your recent backups (one click to restore), and a tool to delete pictures you no longer use.

### Prefer Netlify or Vercel?

Both work the same way and have free tiers: sign in with GitHub, import the repository, leave the build command **empty** and set the publish directory to the root (`/`). They redeploy on every push. For a one-off test without GitHub, drag the folder onto app.netlify.com/drop.

---

## Good to know

- **Everything in `content/` is public** once published, so don't put anything private there.
- **`admin.html` gets published too, and that's harmless.** On the live site it can't save anything; it shows a note telling you to edit from your computer.
- **Backups**: every save keeps the previous version in `content/backups/` (the last 30). That folder is excluded from git, so it stays on your computer.
- **Browsers**: the site needs WebGL 2 (Chrome, Edge, Firefox, and Safari 16.4 and up, including iPhones). Older browsers get a plain list of everything instead of the 3D brain.
- **Accessibility**: visitors who set "reduce motion" get no sway and no drifting text. Pins are real buttons and work with the keyboard, and Esc closes panels.
- **Deep links**: opening a pin puts its ID in the address bar (e.g. `…/#pin-research`), so you can send someone straight to one pin.
- **Hand-editing**: `content/content.js` is plain JSON after the `=`. You can edit it in any text editor if you need to, but keep the editor closed while you do.

## Going back to the version before the 3D interior

- **Just the look**: in the editor, *Look → Brain & slice → Flat slice*, and in *Look → Colours* set *Pin colours* to *Each pin's own* and turn off *Category list*. The brain is then drawn exactly as before, with your original pin colours.
- **All of the code**: the old version is marked in git as `before-3d-interior`. In Terminal, in this folder: `git checkout before-3d-interior -- index.html admin.html assets README.md`. Your words, pins and pictures in `content/` are not touched.

### Getting the neurons between pins back

The version that drew neurons between pins of the same category is marked `before-group-filter`: `git checkout before-group-filter -- index.html admin.html assets README.md`. (`before-neurons` is the one before that, with plain fibre bundles.) These commands overwrite the current code, so commit it first if you want to keep it.

## How it stays smooth

The brain is only redrawn when it moves, and it comes to rest while a pin is open. While it moves it is drawn at about 3 megapixels, and lower still if a device can't keep up; at rest it is always drawn sharp.

## If something looks wrong

- **Adding a picture asks for a folder / says it's "not the website folder"**: the editor needs access to the folder named `website` (the one with `admin.html` inside), once. Choose that folder, not the folder your photos are in. Then click the picture box again and pick your photo from anywhere.
- **iPhone photos (.HEIC) won't add**: Chrome can't open HEIC. In Finder, select the photos → right-click → *Quick Actions* → *Convert Image* → JPEG, then add the JPEGs. (iPhone setting to avoid it: *Settings → Camera → Formats → Most Compatible*.)
- **Where do my original photos go?** Anywhere you like, even `content/images`. The editor always makes its own small `.webp` copy, and only those copies are published (see `.gitignore`), so your full-size originals and their location data stay on your computer.

- **The editor says it can't save / no "Connect" option**: you're in Safari or Firefox. Open `admin.html` in Chrome. (In other browsers, "Download" gives you a `content.js` to drop into `content/` yourself.)
- **"That folder isn't the website folder"**: choose the folder that contains `index.html` and `content/`.
- **The live site didn't change**: check that GitHub Desktop says nothing is left to push, wait a minute, hard-refresh. *Settings → Pages* on github.com shows the latest deployment.
- **A picture doesn't show on the live site**: make sure the commit included the new file in `content/images/` (GitHub Desktop lists it).

## Credits

The brain surface and MRI slices are derived from the ICBM 2009a Nonlinear Symmetric template, © McConnell Brain Imaging Centre, Montreal Neurological Institute, McGill University. The full notice is in `assets/CREDITS.txt`.
