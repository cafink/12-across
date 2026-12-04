# Runtime for tests, word list builds and local serving.
# The project has no dependencies, so nothing is installed here.
FROM node:24-alpine AS dev
WORKDIR /app

# The browser tests also need Chromium & fonts.
FROM dev AS browser
RUN apk add --no-cache chromium font-noto
