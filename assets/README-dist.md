# ReqMod

ReqMod lets you inspect and change the web traffic of the sites you test.

It opens its own Chrome window, separate from your everyday Chrome and with its own logins. It shows every request that window makes. You can then create rules that change what goes in or comes back:

- edit a response body, or just a few fields of it
- change a request body or a GraphQL query
- add or remove headers
- set the status code
- slow requests down, or block them

You can also edit any captured request's body or headers and **Resend** it once, without creating a rule, or keep it with **Save as rule**. Right-click a request and pick **Save request** to keep it in **Saved**, where it stays after you clear the list or restart.

Rules apply from the next request, and the requests they change are highlighted.

Nothing is attached to the browser. Traffic goes through a small local proxy that only ReqMod's Chrome trusts, so human-verification checks keep working.

**Files**

| File | For |
|---|---|
| `ReqMod-@VERSION@-mac.zip` | macOS (Apple Silicon and Intel) |
| `reqmod_@VERSION@_amd64.deb` | Ubuntu / Debian (64-bit) |

**Both need Google Chrome installed.**

---

## Install on macOS

1. Install **Google Chrome** if it isn't installed already.
2. Double-click **ReqMod-@VERSION@-mac.zip** to unzip it.
3. Drag **ReqMod.app** into **Applications**.
4. The app isn't signed with an Apple developer ID, so allow it once. In Terminal:
   ```bash
   xattr -dr com.apple.quarantine /Applications/ReqMod.app
   ```
   Or open ReqMod once, then go to **System Settings → Privacy & Security** and click **Open Anyway**.
5. Open **ReqMod** and click **Launch Chrome**.
6. The first time, macOS asks for your password to add **ReqMod Local CA** to your Keychain. That's how ReqMod's Chrome can show HTTPS traffic.
   - To remove it later, open **Keychain Access**, search "ReqMod Local CA" and delete it.

**Updating:** quit ReqMod, replace **ReqMod.app** in Applications with the new one, and repeat step 4.

**If it won't open,** stop any stuck copy and look at the logs:

```bash
pkill -f "ReqMod.app/Contents/Resources"
cat ~/.local/share/reqmod/logs/launcher.log
cat ~/.local/share/reqmod/logs/reqmod.log
```

---

## Install on Ubuntu

1. Install **Google Chrome** if it isn't installed already.
2. In a terminal, in the folder with the file:
   ```bash
   sudo apt install ./reqmod_@VERSION@_amd64.deb
   ```
3. Open **ReqMod** from the app grid, or run `reqmod`, then click **Launch Chrome**.

**Updating:** run the same `sudo apt install` command with the new `.deb`.

**Removing:**

```bash
sudo apt remove reqmod
```

---

## Good to know

- **Your data:** rules, saved requests, saved URLs and logs are kept in `~/.local/share/reqmod` on both systems. They survive updates.
- **Moving rules between computers:** go to **Rules → Import / Export**.
- **Saved URLs:** the arrow next to **Launch Chrome** opens Chrome straight on a URL you've saved.
- **Logs:** for troubleshooting, they're in `~/.local/share/reqmod/logs`. Ctrl+K → "Open logs folder" opens them.
