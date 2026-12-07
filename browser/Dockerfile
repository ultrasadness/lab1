# The browser service (ADR 0006). Chrome for Testing comes with the image and updates only with Playwright.
FROM node:24.22.1-bookworm-slim@sha256:be8204d4bd327363357f532187b752ff62759c31bedf98e9e18fc08c9cbd605c AS node-runtime

FROM mcr.microsoft.com/playwright:v1.64.0-noble@sha256:06a9939e57531807f8d5fd76ce44b53165ffb7d7501d87ab10e285c20b1e971f

# Replace the NodeSource binary too: both absolute paths and npm's env shebang must use the patched runtime.
# The browser binaries and their matching playwright-core stay at 1.64.0.
COPY --from=node-runtime /usr/local/bin/node /usr/bin/node
RUN ln -sfn /usr/bin/node /usr/local/bin/node

# The Takeover view (#60): a VNC server for each session's display, and one websockify serving upstream noVNC 1.7.0,
# each checked against its checksum. Ubuntu's noVNC is 1.0.0, and its websockify (0.10.0) can't listen on a Unix
# socket, which 0.13.0 can. websockify runs from its source on the image's Python, with no optional modules.
ARG NOVNC_SHA256=b1003a11b6e6e8d8f7f5e5586daae7f8ca651d8aee0aa155ff9ac841c48f52c6
ARG WEBSOCKIFY_SHA256=b6413e364efd04f3c92ec8c17747e3c4adc20157c2ef1c5d019a26d944a46df8
RUN apt-get update \
    && apt-get install -y --no-install-recommends x11vnc=0.9.16-10 \
    && rm -rf /var/lib/apt/lists/* \
    && curl -fsSL -o /tmp/novnc.tgz https://github.com/novnc/noVNC/archive/refs/tags/v1.7.0.tar.gz \
    && curl -fsSL -o /tmp/websockify.tgz https://github.com/novnc/websockify/archive/refs/tags/v0.13.0.tar.gz \
    && echo "$NOVNC_SHA256  /tmp/novnc.tgz" | sha256sum -c - \
    && echo "$WEBSOCKIFY_SHA256  /tmp/websockify.tgz" | sha256sum -c - \
    && mkdir -p /opt/novnc /opt/websockify \
    && tar -xzf /tmp/novnc.tgz -C /opt/novnc --strip-components=1 \
    && tar -xzf /tmp/websockify.tgz -C /opt/websockify --strip-components=1 \
    && rm /tmp/novnc.tgz /tmp/websockify.tgz
# The page a Takeover link opens: noVNC's own, which also says when its Takeover has ended, and the settings it opens
# with. The ended marks live in the service's tmpfs.
COPY takeover/ /opt/novnc/
RUN sed 's#</head>#    <script type="module" src="takeover.js"></script>\n</head>#' /opt/novnc/vnc.html > /opt/novnc/takeover.html \
    && grep -q 'src="takeover.js"' /opt/novnc/takeover.html \
    && ln -s /tmp/takeover/ended /opt/novnc/ended

WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts --no-fund --no-audit && npm cache clean --force

# Managed policies: no password saving, autofill, downloads, permission prompts or Google sign-in in any context.
COPY chrome-policies.json /etc/opt/chrome_for_testing/policies/managed/lab1.json
COPY src ./src

USER pwuser
ENV HOME=/home/pwuser NODE_ENV=production PYTHONDONTWRITEBYTECODE=1
RUN test "$(command -v node)" = /usr/local/bin/node \
    && test "$(node --version)" = v24.22.1 \
    && test "$(/usr/bin/node --version)" = v24.22.1 \
    && command -v x11vnc \
    && PYTHONPATH=/opt/websockify python3 -m websockify --help | grep -q -- --unix-listen
CMD ["node", "src/main.ts"]
