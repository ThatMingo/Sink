# The box GitHub runs the browser tests in (.github/workflows/browser-tests.yml): Playwright's own image
# with its browsers (Chromium, and WebKit, Safari's engine), the Playwright package for them, and what the tests
# themselves use. Only for the tests: nothing of it is in Sink or its images. The image and the package always have the
# same version (https://playwright.dev/docs/docker, checked 2026-12-27: 1.66.1, for ARM and Intel/AMD).
FROM mcr.microsoft.com/playwright:v1.66.1-noble
LABEL sink-browser-tests=1
RUN apt-get update && apt-get install -y --no-install-recommends fonts-dejavu-core python3 unzip \
  && rm -rf /var/lib/apt/lists/*
RUN npm install --global --no-audit --no-fund playwright@1.66.1
# Sink's own Node version (.nvmrc) in place of the newer one of the image.
COPY --from=node:24-trixie-slim /usr/local/bin/node /usr/local/bin/node
ENV PLAYWRIGHT_MODULE=/usr/local/lib/node_modules/playwright/index.mjs
