#!/usr/bin/env python3
"""Installs (or removes) the Price Compare AI helper so Chrome can start it.

  python3 install.py                 install for Chrome, Chromium, Edge and Brave
  python3 install.py --claude PATH   use this Claude CLI instead of the one found on PATH
  python3 install.py --extension-id ID   if Chrome shows a different ID for the extension
  python3 install.py --uninstall     remove everything this script added

macOS, Linux and Windows. Python 3.8+ standard library only. Nothing is downloaded.
"""
import argparse
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
NAME = "com.pricecompare.claude"
DEFAULT_ID = "igcmfadgokmcnledogjhnfmdiipifkkl"   # fixed by the "key" in the extension's manifest.json
IS_WIN = os.name == "nt"
IS_MAC = sys.platform == "darwin"

sys.path.insert(0, HERE)
import pc_host  # noqa: E402  (reuses its Claude discovery)

MAC_DIRS = ["Google/Chrome", "Google/Chrome Beta", "Google/Chrome Canary", "Chromium", "Microsoft Edge",
            "BraveSoftware/Brave-Browser", "Vivaldi", "Arc/User Data"]
LINUX_DIRS = ["google-chrome", "google-chrome-beta", "google-chrome-unstable", "chromium", "microsoft-edge",
              "BraveSoftware/Brave-Browser", "vivaldi"]
WIN_KEYS = [r"Software\Google\Chrome", r"Software\Chromium", r"Software\Microsoft\Edge",
            r"Software\BraveSoftware\Brave-Browser", r"Software\Vivaldi"]


def manifest_targets():
    """Folders that should hold the host manifest (macOS / Linux)."""
    home = os.path.expanduser("~")
    base = os.path.join(home, "Library", "Application Support") if IS_MAC else os.path.join(home, ".config")
    out = []
    for i, d in enumerate(MAC_DIRS if IS_MAC else LINUX_DIRS):
        browser_dir = os.path.join(base, d)
        if i == 0 or os.path.isdir(browser_dir):     # always Google Chrome, others only if installed
            out.append(os.path.join(browser_dir, "NativeMessagingHosts"))
    return out


def write_json(path, obj):
    with open(path, "w", encoding="utf-8") as f:
        json.dump(obj, f, indent=2)


def install(args):
    py = sys.executable
    if sys.version_info < (3, 8):
        sys.exit("Python 3.8 or newer is needed (found %s)." % sys.version.split()[0])
    claude = pc_host.find_claude(args.claude)
    print("Python:      ", py)
    if claude:
        env = pc_host.child_env({}, claude)
        code, out, err = pc_host.run_quick([claude, "--version"], env)
        print("Claude CLI:  ", claude, "-", out or err or ("exit %s" % code))
        code, out, _ = pc_host.run_quick([claude, "auth", "status", "--json"], env)
        try:
            auth = json.loads(out)
            print("Signed in:   ", "yes (%s)" % auth.get("authMethod") if auth.get("loggedIn")
                  else "NO - run `claude` once in a terminal and sign in, or set ANTHROPIC_API_KEY")
        except ValueError:
            pass
    else:
        print("Claude CLI:   NOT FOUND. Install Claude Code (https://code.claude.com/docs/en/setup), then run this"
              " script again, or pass --claude /full/path/to/claude.")
    write_json(os.path.join(HERE, "host_config.json"), {"claude_path": claude or "", "python_path": py})

    if IS_WIN:
        launcher = os.path.join(HERE, "pc_host_launcher.bat")
        with open(launcher, "w", encoding="utf-8", newline="\r\n") as f:
            f.write('@echo off\n"%s" -u "%s" %%*\n' % (py, os.path.join(HERE, "pc_host.py")))
    else:
        launcher = os.path.join(HERE, "pc_host_launcher.sh")
        with open(launcher, "w", encoding="utf-8") as f:
            f.write('#!/bin/sh\nexec "%s" "%s" "$@"\n' % (py, os.path.join(HERE, "pc_host.py")))
        for p in (launcher, os.path.join(HERE, "pc_host.py"), os.path.join(HERE, "pc_mcp.py")):
            os.chmod(p, 0o755)
        if IS_MAC:   # files from a downloaded zip carry a quarantine flag
            subprocess.run(["xattr", "-dr", "com.apple.quarantine", HERE], stderr=subprocess.DEVNULL, check=False)

    manifest = {"name": NAME, "description": "Price Compare AI helper: runs the Claude CLI for the extension",
                "path": launcher, "type": "stdio", "allowed_origins": ["chrome-extension://%s/" % args.extension_id]}
    if IS_WIN:
        import winreg  # noqa: PLC0415
        mpath = os.path.join(HERE, NAME + ".json")
        write_json(mpath, manifest)
        for k in WIN_KEYS:
            key = winreg.CreateKey(winreg.HKEY_CURRENT_USER, k + "\\NativeMessagingHosts\\" + NAME)
            winreg.SetValueEx(key, "", 0, winreg.REG_SZ, mpath)
            winreg.CloseKey(key)
        print("Registered:   %s (Chrome, Chromium, Edge, Brave, Vivaldi)" % mpath)
    else:
        for d in manifest_targets():
            os.makedirs(d, exist_ok=True)
            write_json(os.path.join(d, NAME + ".json"), manifest)
            print("Registered:  ", os.path.join(d, NAME + ".json"))
    print("\nDone. Extension ID allowed: %s" % args.extension_id)
    print("Reload the extension (chrome://extensions) and open its Settings page to check the connection.")


def uninstall(_args):
    if IS_WIN:
        import winreg  # noqa: PLC0415
        for k in WIN_KEYS:
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, k + "\\NativeMessagingHosts\\" + NAME)
            except OSError:
                pass
    else:
        for d in manifest_targets():
            try:
                os.remove(os.path.join(d, NAME + ".json"))
                print("Removed:", os.path.join(d, NAME + ".json"))
            except OSError:
                pass
    for f in ("host_config.json", "pc_host_launcher.sh", "pc_host_launcher.bat", NAME + ".json"):
        try:
            os.remove(os.path.join(HERE, f))
        except OSError:
            pass
    shutil.rmtree(os.path.join(HERE, "__pycache__"), ignore_errors=True)
    print("The helper is uninstalled. You can now delete this folder.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--extension-id", default=DEFAULT_ID)
    ap.add_argument("--claude", help="full path to the claude executable")
    ap.add_argument("--uninstall", action="store_true")
    a = ap.parse_args()
    uninstall(a) if a.uninstall else install(a)
