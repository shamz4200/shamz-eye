#!/usr/bin/env python3
"""Holehe selective retry — run ONLY the requested sites for one email.

Holehe 1.61's CLI has no --only site filter, so this script imports
holehe's own modules (import_submodules / get_functions / launch_module)
and runs just the sites Shamz Eye asks for, printing the same
`[+] / [-] / [x]` lines the provider already parses, plus the
`<N> websites checked in <T> seconds` summary line.

Usage:
    holehe-retry.py <email> --sites google.com,gravatar.com [--timeout 10]

Costs nothing — Holehe only probes each site's forgot-password /
registration flow. Run with the OSINT venv python so holehe's own
httpx/trio are importable. The NO_PROXY quirk from the provider
applies here too: the caller strips no_proxy/NO_PROXY/all_proxy/
ALL_PROXY from the environment before spawning.
"""
import argparse
import re
import sys
import time

import trio
import httpx

from holehe.core import get_functions, import_submodules, launch_module

# Site key -> domain, copied verbatim from holehe 1.61's own
# launch_module() in holehe/core.py. If holehe is upgraded, re-copy
# this map from the new core.py.
SITE_DOMAINS = {
  "aboutme": "about.me",
  "adobe": "adobe.com",
  "amazon": "amazon.com",
  "amocrm": "amocrm.com",
  "anydo": "any.do",
  "archive": "archive.org",
  "armurerieauxerre": "armurerie-auxerre.com",
  "atlassian": "atlassian.com",
  "axonaut": "axonaut.com",
  "babeshows": "babeshows.co.uk",
  "badeggsonline": "badeggsonline.com",
  "biosmods": "bios-mods.com",
  "biotechnologyforums": "biotechnologyforums.com",
  "bitmoji": "bitmoji.com",
  "blablacar": "blablacar.com",
  "blackworldforum": "blackworldforum.com",
  "blip": "blip.fm",
  "blitzortung": "forum.blitzortung.org",
  "bluegrassrivals": "bluegrassrivals.com",
  "bodybuilding": "bodybuilding.com",
  "buymeacoffee": "buymeacoffee.com",
  "cambridgemt": "discussion.cambridge-mt.com",
  "caringbridge": "caringbridge.org",
  "chinaphonearena": "chinaphonearena.com",
  "clashfarmer": "clashfarmer.com",
  "codecademy": "codecademy.com",
  "codeigniter": "forum.codeigniter.com",
  "codepen": "codepen.io",
  "coroflot": "coroflot.com",
  "cpaelites": "cpaelites.com",
  "cpahero": "cpahero.com",
  "cracked_to": "cracked.to",
  "crevado": "crevado.com",
  "deliveroo": "deliveroo.com",
  "demonforums": "demonforums.net",
  "devrant": "devrant.com",
  "diigo": "diigo.com",
  "discord": "discord.com",
  "docker": "docker.com",
  "dominosfr": "dominos.fr",
  "ebay": "ebay.com",
  "ello": "ello.co",
  "envato": "envato.com",
  "eventbrite": "eventbrite.com",
  "evernote": "evernote.com",
  "fanpop": "fanpop.com",
  "firefox": "firefox.com",
  "flickr": "flickr.com",
  "freelancer": "freelancer.com",
  "freiberg": "drachenhort.user.stunet.tu-freiberg.de",
  "garmin": "garmin.com",
  "github": "github.com",
  "google": "google.com",
  "gravatar": "gravatar.com",
  "hubspot": "hubspot.com",
  "imgur": "imgur.com",
  "insightly": "insightly.com",
  "instagram": "instagram.com",
  "issuu": "issuu.com",
  "koditv": "forum.kodi.tv",
  "komoot": "komoot.com",
  "laposte": "laposte.fr",
  "lastfm": "last.fm",
  "lastpass": "lastpass.com",
  "mail_ru": "mail.ru",
  "mybb": "community.mybb.com",
  "myspace": "myspace.com",
  "nattyornot": "nattyornotforum.nattyornot.com",
  "naturabuy": "naturabuy.fr",
  "ndemiccreations": "forum.ndemiccreations.com",
  "nextpvr": "forums.nextpvr.com",
  "nike": "nike.com",
  "nimble": "nimble.com",
  "nocrm": "nocrm.io",
  "nutshell": "nutshell.com",
  "odnoklassniki": "ok.ru",
  "office365": "office365.com",
  "onlinesequencer": "onlinesequencer.net",
  "parler": "parler.com",
  "patreon": "patreon.com",
  "pinterest": "pinterest.com",
  "pipedrive": "pipedrive.com",
  "plurk": "plurk.com",
  "pornhub": "pornhub.com",
  "protonmail": "protonmail.ch",
  "quora": "quora.com",
  "rambler": "rambler.ru",
  "redtube": "redtube.com",
  "replit": "replit.com",
  "rocketreach": "rocketreach.co",
  "samsung": "samsung.com",
  "seoclerks": "seoclerks.com",
  "sevencups": "7cups.com",
  "smule": "smule.com",
  "snapchat": "snapchat.com",
  "soundcloud": "soundcloud.com",
  "sporcle": "sporcle.com",
  "spotify": "spotify.com",
  "strava": "strava.com",
  "taringa": "taringa.net",
  "teamleader": "teamleader.eu",
  "teamtreehouse": "teamtreehouse.com",
  "tellonym": "tellonym.me",
  "thecardboard": "thecardboard.org",
  "therianguide": "forums.therian-guide.com",
  "thevapingforum": "thevapingforum.com",
  "tumblr": "tumblr.com",
  "tunefind": "tunefind.com",
  "twitter": "twitter.com",
  "venmo": "venmo.com",
  "vivino": "vivino.com",
  "voxmedia": "voxmedia.com",
  "vrbo": "vrbo.com",
  "vsco": "vsco.co",
  "wattpad": "wattpad.com",
  "wordpress": "wordpress.com",
  "xing": "xing.com",
  "xnxx": "xnxx.com",
  "xvideos": "xvideos.com",
  "yahoo": "yahoo.com",
  "zoho": "zoho.com"
}

EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def main(argv=None):
    parser = argparse.ArgumentParser(
        description="Retry only the given Holehe sites for one email.")
    parser.add_argument("email", help="Target email address")
    parser.add_argument("--sites", required=True,
                        help="Comma-separated site domains, e.g. google.com,gravatar.com")
    parser.add_argument("--timeout", type=float, default=10,
                        help="Per-request timeout in seconds (default 10)")
    args = parser.parse_args(argv)

    if not EMAIL_RE.fullmatch(args.email):
        print("[-] Please enter a target email !", file=sys.stderr)
        return 2

    requested = []
    seen = set()
    for site in args.sites.split(","):
        site = site.strip().lower()
        if site and site not in seen:
            seen.add(site)
            requested.append(site)
    if not requested:
        print("[-] No sites requested", file=sys.stderr)
        return 2

    domain_to_name = {domain: name for name, domain in SITE_DOMAINS.items()}
    wanted_names = set()
    for site in requested:
        name = domain_to_name.get(site)
        if name is None:
            print(f"[!] Unknown Holehe site skipped: {site}", file=sys.stderr)
            continue
        wanted_names.add(name)
    if not wanted_names:
        print("[-] No requested site is a Holehe site", file=sys.stderr)
        return 2

    modules = import_submodules("holehe.modules")
    websites = [fn for fn in get_functions(modules) if fn.__name__ in wanted_names]
    # diigo is listed twice by holehe — run it once.
    deduped = []
    seen_names = set()
    for fn in websites:
        if fn.__name__ not in seen_names:
            seen_names.add(fn.__name__)
            deduped.append(fn)
    websites = deduped

    start_time = time.time()
    out = []

    async def run_all():
        client = httpx.AsyncClient(timeout=args.timeout)
        try:
            async with trio.open_nursery() as nursery:
                for website in websites:
                    nursery.start_soon(launch_module, website, args.email, client, out)
        finally:
            await client.aclose()

    trio.run(run_all)
    out = sorted(out, key=lambda i: i["name"])

    # Plain [+] / [-] / [x] lines only — no extra text after the domain,
    # so the provider's line parser matches every result.
    for result in out:
        if result["rateLimit"]:
            print(f"[x] {result['domain']}")
        elif result["exists"]:
            print(f"[+] {result['domain']}")
        else:
            print(f"[-] {result['domain']}")
    print()
    print("[+] Email used, [-] Email not used, [x] Rate limit")
    print(f"{len(websites)} websites checked in "
          f"{round(time.time() - start_time, 2)} seconds")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
