# Shamz Eye — production image for Render (DRAFT, 2026-12-05, not deployed).
#
# BUILD CONTEXT: the repo root, which must contain:
#   gods-eye-view/   (the fork — package.json, server/, src/, config/)
#   osint/arf-trimmed.json   (OSINT Framework data, 112 KB)
#   Dockerfile, render.yaml (this file's siblings)
# Do NOT put osint/venv, osint/venv-maigret, osint/venv-spiderfoot,
# osint/bin, osint/jobs, osint/tmp or osint/theHarvester-src in the
# repo — the venvs and the Amass binary are rebuilt/fetched here,
# jobs/tmp are runtime state, and theHarvester-src must never be
# copied anywhere.
#
# The app is one process: `vite preview` serves the built frontend AND
# runs every /api/* provider as middleware (verified locally 2026-12-05:
# root 200, /api/shamz-markets live, /api/osint/framework live,
# /api/osint/sherlock list 200, unknown /api route 404).
# Same Node as upstream (package.json engines, upstream Dockerfile),
# pinned by digest.
#
# --- Stage 1: build the frontend -------------------------------------------
FROM node:24.14.0-slim@sha256:d8e448a56fc63242f70026718378bd4b00f8c82e78d20eefb199224a4d8e33d8 AS build

ENV PUPPETEER_SKIP_DOWNLOAD=1

WORKDIR /build/gods-eye-view
COPY gods-eye-view/package.json gods-eye-view/package-lock.json ./
RUN npm ci
COPY gods-eye-view/. ./
# Do NOT cap the heap here: the 512 MB cap aborts the Rollup build
# (learned 2026-12-05). Default heap on the build machine is fine.
RUN npm run build

# --- Stage 2: runtime -------------------------------------------------------
FROM node:24.14.0-slim@sha256:d8e448a56fc63242f70026718378bd4b00f8c82e78d20eefb199224a4d8e33d8

ENV PUPPETEER_SKIP_DOWNLOAD=1

# exiftool for the photo-metadata tool; Python for the OSINT venvs
# (Sherlock + Holehe, and Maigret in its own venv). sqlite3 for the
# Amass provider (it reads subdomain names from the asset DB with the
# sqlite3 CLI — see server/providers/osint-amass.js). curl fetches the
# Amass release below. util-linux provides runuser for the as-node
# smoke test on theHarvester (see below). git is NOT needed at runtime.
RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    libimage-exiftool-perl python3 python3-venv ca-certificates curl sqlite3 unzip util-linux \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy the built app (dist/ + server/ + src/ + config/ + node_modules)
# from the build stage.
COPY --from=build --chown=node:node /build/gods-eye-view /app/gods-eye-view
# OSINT Framework data file (read-only, served from disk, cached in memory).
COPY --chown=node:node osint/arf-trimmed.json /app/osint/arf-trimmed.json
COPY --chown=node:node osint/webcams.json /app/osint/webcams.json
# Holehe selective-retry script (item 12, 2026-12-09): the provider shells
# out to this file at /app/osint/holehe-retry.py with the OSINT venv
# python. Without this COPY the retry path 503s live (the file is not
# part of the venv rebuild below).
COPY --chown=node:node osint/holehe-retry.py /app/osint/holehe-retry.py

# Rebuild the OSINT venv in the image — never copy the host venv (it embeds
# host paths and is ~185 MB). Versions pinned to what is verified live:
# Sherlock 0.16.2, Holehe 1.61. Debian bookworm python3 is 3.11; both tools
# support it. Smoke-test the tools so a broken install fails the build.
# NOTE 2026-12-06: holehe 1.61 has NO --version flag (argparse demands an
# EMAIL positional, exit 2 — this broke the first two Render builds) and
# its CLI phones home to pypi.org on every run via check_update(), so the
# smoke test uses `pip show` instead — it proves the pinned package is
# installed without running the CLI.
RUN python3 -m venv /app/osint/venv \
  && /app/osint/venv/bin/pip install --no-cache-dir \
    sherlock-project==0.16.2 holehe==1.61 \
  && /app/osint/venv/bin/sherlock --version \
  && /app/osint/venv/bin/pip show holehe \
  && exiftool -ver

# Maigret lives in its OWN venv (maigret 0.6.7, verified 2026-12-06) —
# separate from the Sherlock/Holehe venv to avoid dependency conflicts.
# Same rule as above: rebuild here, never copy the host venv.
RUN python3 -m venv /app/osint/venv-maigret \
  && /app/osint/venv-maigret/bin/pip install --no-cache-dir \
    maigret==0.6.7 \
  && /app/osint/venv-maigret/bin/maigret --version

# Amass 5.1.3 (OWASP, Apache 2.0) — official release binary for the
# subdomain-enumeration provider. The OFFICIAL binary is correct here:
# Render containers have normal DNS/UDP, so the VM-only source patch
# (connected-UDP sockets, system resolvers — see
# amass-build/amass-resolvers.patch) is not needed in the image, and
# the patched binary must never be copied in (osint/bin is local-only,
# never pushed). Same CLI either way.
RUN mkdir -p /app/osint/bin \
  && curl -fsSL -o /tmp/amass.tar.gz \
    https://github.com/owasp-amass/amass/releases/download/v5.1.3/amass_linux_amd64.tar.gz \
  && tar -xzf /tmp/amass.tar.gz -C /tmp \
  && mv /tmp/amass_linux_amd64/amass /app/osint/bin/amass \
  && rm -rf /tmp/amass.tar.gz /tmp/amass_linux_amd64 \
  && /app/osint/bin/amass -version

# Subfinder 2.17.0 (projectdiscovery, MIT) — official release binary
# for the subdomain-enumeration provider. Static Go binary, no build
# step: unzip and place. Same binary as the local install
# (osint/bin/subfinder, verified 2026-12-06). The provider always
# passes -duc (disable update check) — see
# server/providers/osint-subfinder.js.
RUN curl -fsSL -o /tmp/subfinder.zip \
    https://github.com/projectdiscovery/subfinder/releases/download/v2.17.0/subfinder_2.17.0_linux_amd64.zip \
  && unzip -o -q /tmp/subfinder.zip -d /tmp/subfinder \
  && mv /tmp/subfinder/subfinder /app/osint/bin/subfinder \
  && rm -rf /tmp/subfinder.zip /tmp/subfinder \
  && /app/osint/bin/subfinder -version

# theHarvester 5.0.0 (laramies/theHarvester, MIT) — domain-intelligence
# provider. Cloned here at the pinned commit (full SHA below =
# 6879577, master HEAD verified 2026-12-06); the clone is NOT copied
# from the host — theHarvester-src is local-only and must never be
# pushed. The tool requires Python >= 3.14 + uv, so uv is installed
# from astral's installer and `uv sync` fetches Python 3.14 itself
# and builds the project venv at theHarvester-src/.venv — the same
# layout as the local install (see
# ~/workspace/shamz-eye/theharvester-build/NOTES.md). The provider
# shells out to .venv/bin/theHarvester directly; never pip install
# the `theHarvester` package (0.0.1 stub, no binary).
#
# LIVE FIX 2026-12-07 (jobs failed on Render, panel showed
# "OSINT domain search unavailable"): uv's DEFAULT managed-Python
# dir is under the build user's home (/root/.local/share/uv/python),
# so the venv's python symlink pointed outside /app into /root,
# which is mode 700 — the runtime user `node` could not traverse
# it and every spawn failed, although the root smoke test passed.
# UV_PYTHON_INSTALL_DIR (below) forces uv to install Python 3.14
# under /app, which is chowned to node later in this file, so the
# venv's python stays reachable at runtime. The readlink check
# fails the build if the symlink ever points outside /app again,
# and the runuser smoke test proves user node can actually execute
# the tool — the root-only smoke test could not catch this bug.
ENV UV_PYTHON_INSTALL_DIR=/app/osint/uv-python
RUN mkdir -p /app/osint \
  && curl -fsSL -o /tmp/theharvester.tar.gz \
    https://codeload.github.com/laramies/theHarvester/tar.gz/68795778ae45529921457023e94c5cc3238abfdf \
  && tar -xzf /tmp/theharvester.tar.gz -C /tmp \
  && mv /tmp/theHarvester-68795778ae45529921457023e94c5cc3238abfdf /app/osint/theHarvester-src \
  && rm -f /tmp/theharvester.tar.gz \
  && curl -fsSL https://astral.sh/uv/install.sh | sh \
  && export PATH="$HOME/.local/bin:$PATH" \
  && cd /app/osint/theHarvester-src && uv sync \
  && .venv/bin/theHarvester -h > /dev/null \
  && .venv/bin/python --version \
  && echo "venv python: $(readlink .venv/bin/python)" \
  && readlink .venv/bin/python | grep -q '^/app/osint/uv-python/' \
  && runuser -u node -- /app/osint/theHarvester-src/.venv/bin/theHarvester -h > /dev/null

# SpiderFoot 4.4.10 (smicallef/spiderfoot, MIT) — domain-intelligence
# provider. Installed from PyPI as `spiderfoot-ng` into its OWN venv
# (Maigret pattern — separate venv to avoid dependency conflicts;
# requires Python >= 3.10, Debian bookworm python3 is 3.11). NEVER
# `pip install spiderfoot` — that PyPI name is a quarantined
# placeholder (Sep 2026). The console script is `spiderfoot-ng`
# (entry point sf:cli_main); there is no `spiderfoot` binary. The
# provider shells out to the venv binary with a curated passive
# module set (see server/providers/osint-spiderfoot.js) and runs each
# job with HOME=<jobdir> so SpiderFoot's scan DB stays inside the job
# dir. The runuser smoke test proves user node can actually execute
# the tool — the theHarvester live fix (above) proved a root-only
# smoke test cannot catch a node-permission failure.
RUN python3 -m venv /app/osint/venv-spiderfoot \
  && /app/osint/venv-spiderfoot/bin/pip install --no-cache-dir \
    spiderfoot-ng==4.4.10 \
  && /app/osint/venv-spiderfoot/bin/spiderfoot-ng -V \
  && runuser -u node -- /app/osint/venv-spiderfoot/bin/spiderfoot-ng -V

# Runtime state dirs (ephemeral on Render free tier — jobs vanish on
# redeploy/spin-down; the Sherlock panel reads a dead job as 'interrupted').
RUN mkdir -p /app/osint/jobs /app/osint/tmp \
  /app/gods-eye-view/.gev-cache /app/gods-eye-view/.gev-logs \
  && chown -R node:node /app

# Path fix applied 2026-12-06 (clean fix, $shamz's call): the two OSINT
# providers that hardcoded /home/hatch/... paths (osint-holehe.js,
# osint-framework.js) now use relative paths like Sherlock does, so no
# symlinks are needed here. The old symlink workaround was removed
# with the fix.

USER node

# Bind all interfaces — Render routes to the container on $PORT (typically
# 10000). This does NOT widen the Host allowlist: only localhost, IPs and
# names in GEV_ALLOWED_HOSTS are accepted (build/allowedHosts.js).
ENV HOST=0.0.0.0
ENV NODE_ENV=production
# Provider Settings refuses remote key saves on a shared instance: keys
# come from Render env vars only (see render.yaml, sync: false entries).
ENV GEV_KEY_SETUP_TRUSTED_PEERS=none

# Render injects $PORT. vite preview does NOT read $PORT from the vite
# config (only server.port does), so pass it explicitly. --host 0.0.0.0
# is required: the default bind is localhost, which Render cannot reach.
CMD ["sh", "-c", "cd /app/gods-eye-view && exec npx vite preview --port \"${PORT:-4173}\" --host 0.0.0.0"]
